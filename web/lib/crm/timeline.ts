import { toInstant } from "@/lib/crm/dates"
import { FORM_STATUS_LABELS, OUTCOME_LABELS } from "@/lib/crm/labels"
import type { GolferRow } from "@/lib/crm/leads"
import {
  CLOSED_REASONS, INQUIRY_STATUSES, PITCH_STATUSES, STAGES, labelOf,
  type CrmData, type EventRow,
} from "@/lib/crm/types"

/**
 * One timeline from two sources: the activity log (cfd_crm_events, written by
 * triggers and admin clicks) and history worked out from the records' own
 * dates, which covers everything from before the log existed. When both know
 * about the same thing, the log wins and the worked-out copy is dropped.
 *
 * Labels never include golfer names or message text: a golfer is shown by ref.
 */

export interface TimelineItem {
  id: string
  at: string
  label: string
  actor: string
  shopIds: string[]
  golferKey: string | null
  golferRef: string | null
  entityId: string | null
  /** Belongs in the Overview activity feed (logged, or a new arrival). */
  feed: boolean
  /** Concerns a hidden or test request; left out of the feed and shop pages. */
  test: boolean
}

export const ACTOR_LABELS: Record<string, string> = {
  admin: "Admin", site: "Site form", system: "System", backfill: "Backfill", bot: "Bot",
}

const isTestName = (name: string) => /^\s*test\b/i.test(name)
const inquiryKind = (kind: string) => (kind === "other" ? "Shop inquiry" : `Shop inquiry (${kind})`)
const present = (ids: (string | null | undefined)[]): string[] => [...new Set(ids.filter((x): x is string => Boolean(x)))]

/* ── Logged events ── */

const PLAIN_LABELS: Record<string, string> = {
  lead_received: "Golfer request received",
  lead_hidden: "Request hidden as a test",
  lead_unhidden: "Request shown again",
  note_added: "Note added",
  claim_submitted: "Claim submitted",
  claim_approved: "Claim approved",
  claim_rejected: "Claim rejected",
  shop_claimed: "Listing claimed (Verified badge)",
  submission_rejected: "Submission rejected",
  update_requested: "Listing update requested",
  update_done: "Listing update done",
  update_rejected: "Listing update rejected",
  linked_to_listing: "Linked to this listing",
  change_not_saved: "The change above did not save",
}

function eventLabel(e: EventRow, shopName: (id: string | null) => string): string {
  const from = e.from_value
  const to = e.to_value ?? ""
  switch (e.event_type) {
    case "lead_stage_changed": {
      const reason = e.summary && CLOSED_REASONS.some((r) => r.value === e.summary)
        ? ` (${labelOf(CLOSED_REASONS, e.summary).toLowerCase()})` : ""
      return `Stage: ${from ? `${labelOf(STAGES, from)} to ` : ""}${labelOf(STAGES, to)}${reason}`
    }
    case "lead_closed_reason_changed":
      return `Closed reason: ${labelOf(CLOSED_REASONS, to)}`
    case "lead_rerouted": {
      const label = from
        ? `Matched shop changed from ${shopName(from)} to ${shopName(e.to_value)}`
        : `Matched to ${shopName(e.to_value)}`
      // The reroute action records the old shop contact in the summary.
      return e.summary?.startsWith("Rerouted; previous shop contact: ")
        ? `${label} (${e.summary.slice("Rerouted; ".length)})`
        : label
    }
    case "lead_form_status_changed":
      return `Form status: ${FORM_STATUS_LABELS[to] ?? to}`
    case "lead_form_outcome_changed":
      return e.to_value ? `Form outcome: ${OUTCOME_LABELS[to] ?? to}` : "Form outcome cleared"
    case "pitch_status_changed":
      return to === "do_not_pitch" ? "Marked do not pitch" : `Pitch status: ${labelOf(PITCH_STATUSES, to)}`
    case "inquiry_status_changed":
      return `Inquiry status: ${labelOf(INQUIRY_STATUSES, to)}`
  }
  return PLAIN_LABELS[e.event_type] ?? e.summary ?? e.event_type.replace(/_/g, " ")
}

/** Names for the thing an event records, used to drop worked-out duplicates. */
function eventKeys(e: EventRow): string[] {
  if (e.event_type === "pitch_status_changed") return [`pitch:${e.shop_id ?? e.entity_id}:${e.to_value}`]
  return present([e.entity_id, e.fitting_request_id, e.cfd_lead_id]).map((id) => `${e.event_type}:${id}`)
}

/* ── The merged timeline ── */

export function buildTimeline(data: CrmData, golfers: GolferRow[]): TimelineItem[] {
  const shopName = (id: string | null) => (id && data.shops.get(id)?.name) || "another shop"
  const golferById = new Map<string, GolferRow>()
  for (const g of golfers) {
    if (g.lead) golferById.set(g.lead.id, g)
    if (g.request) golferById.set(g.request.id, g)
  }

  // Approving logs "published" before the listing is linked and again after;
  // keep only the linked one.
  const linkedSubmissions = new Set(
    data.events.filter((e) => e.event_type === "submission_published" && e.shop_id).map((e) => e.entity_id),
  )
  const events = data.events.filter(
    (e) => !(e.event_type === "submission_published" && !e.shop_id && linkedSubmissions.has(e.entity_id)),
  )

  const submissions = new Map(data.submissions.map((s) => [s.id, s]))
  const logged = new Set(events.flatMap(eventKeys))

  const items: TimelineItem[] = events.map((e) => {
    const golfer = golferById.get(e.cfd_lead_id ?? "") ?? golferById.get(e.fitting_request_id ?? "") ?? null
    const submission = e.entity_type === "submission" ? submissions.get(e.entity_id ?? "") : undefined
    const label =
      submission && e.event_type === "submission_received" ? `Submission received: ${submission.name}`
        : submission && e.event_type === "submission_published" ? `Submission published: ${submission.name}`
          : eventLabel(e, shopName)
    return {
      id: e.id,
      at: toInstant(e.occurred_at),
      label,
      actor: ACTOR_LABELS[e.actor] ?? e.actor,
      shopIds: present([e.shop_id, e.event_type === "lead_rerouted" ? e.from_value : null]),
      golferKey: golfer?.key ?? null,
      golferRef: golfer?.ref ?? null,
      entityId: e.entity_id,
      feed: true,
      test: Boolean(golfer?.hidden) || Boolean(submission && isTestName(submission.name)),
    }
  })

  /* Adds history read from a record's own date, unless the log already has it. */
  const add = (
    at: string | null | undefined,
    label: string,
    keys: string[],
    extra: Partial<Pick<TimelineItem, "actor" | "shopIds" | "entityId" | "feed" | "test">> & { golfer?: GolferRow },
  ) => {
    if (!at || keys.some((k) => logged.has(k))) return
    const { golfer, ...rest } = extra
    items.push({
      id: `derived:${keys[0]}`,
      at: toInstant(at),
      label,
      actor: ACTOR_LABELS.system,
      shopIds: golfer ? present([golfer.shopId, golfer.reroutedFromId]) : [],
      golferKey: golfer?.key ?? null,
      golferRef: golfer?.ref ?? null,
      entityId: null,
      feed: false,
      test: Boolean(golfer?.hidden),
      ...rest,
    })
  }

  for (const g of golfers) {
    const fr = g.request
    const ids = present([fr?.id, g.lead?.id])
    add(g.receivedAt, "Golfer request received", ids.map((id) => `lead_received:${id}`), {
      golfer: g, feed: true, actor: fr ? ACTOR_LABELS.site : "Email",
    })
    if (!fr) continue
    add(fr.notified_at, "New-request email sent", [`notified:${fr.id}`], { golfer: g })
    add(fr.shop_sent_at, "Sent to the shop (no golfer contact details)", [`shop_sent:${fr.id}`], { golfer: g })
    add(fr.owner_forwarded_at, "Forwarded to the verified owner", [`owner_forwarded:${fr.id}`], { golfer: g })
    if (fr.outcome) {
      add(fr.outcome_at, `Form outcome: ${OUTCOME_LABELS[fr.outcome] ?? fr.outcome}`,
        [`lead_form_outcome_changed:${fr.id}`], { golfer: g })
    }
  }

  // Claims don't record when they were reviewed. An approval's date is the
  // shop's claimed_at; a rejection's isn't known, so it's noted on the claim.
  const approvalShown = new Set<string>()
  for (const c of [...data.claims].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const shopIds = [c.shop_id]
    const rejected = c.review_status === "rejected" && !logged.has(`claim_rejected:${c.id}`)
    add(c.created_at, `Claim submitted${rejected ? " (later rejected)" : ""}`, [`claim_submitted:${c.id}`], {
      shopIds, entityId: c.id, feed: true, actor: ACTOR_LABELS.site,
    })
    if (c.review_status !== "approved" || approvalShown.has(c.shop_id)) continue
    approvalShown.add(c.shop_id)
    add(data.shops.get(c.shop_id)?.claimed_at, "Claim approved", [`claim_approved:${c.id}`], { shopIds, entityId: c.id })
  }

  for (const s of data.submissions) {
    const shopIds = present([s.published_shop_id])
    const rejected = s.review_status === "rejected" && !logged.has(`submission_rejected:${s.id}`)
    const test = isTestName(s.name)
    add(s.created_at, `Submission received: ${s.name}${rejected ? " (later rejected)" : ""}`,
      [`submission_received:${s.id}`], { shopIds, entityId: s.id, feed: true, test, actor: ACTOR_LABELS.site })
    const listed = s.published_shop_id ? data.shops.get(s.published_shop_id)?.created_at : null
    const publishedAt = s.published_at ?? (listed && Date.parse(listed) >= Date.parse(s.created_at) ? listed : null)
    if (s.review_status === "approved") {
      add(publishedAt, `Submission published: ${s.name}`, [`submission_published:${s.id}`], { shopIds, entityId: s.id, test })
    }
  }

  for (const u of data.updates) {
    const closed =
      u.review_status === "done" && !logged.has(`update_done:${u.id}`) ? " (since done)"
        : u.review_status === "rejected" && !logged.has(`update_rejected:${u.id}`) ? " (later rejected)" : ""
    add(u.created_at, `Listing update requested${closed}`, [`update_requested:${u.id}`], {
      shopIds: [u.shop_id], entityId: u.id, feed: true, actor: ACTOR_LABELS.site,
    })
  }

  for (const o of data.ownerEdits) {
    const what = o.kind === "identity_request" ? "Owner asked for an identity change" : "Owner sent edits"
    add(o.created_at, what, [`owner_edit_sent:${o.id}`], { shopIds: [o.shop_id], entityId: o.id, actor: "Owner portal" })
    if (o.review_status !== "new") {
      add(o.reviewed_at, `Owner edits ${o.review_status}`, [`owner_edit_reviewed:${o.id}`], {
        shopIds: [o.shop_id], entityId: o.id, actor: ACTOR_LABELS.admin,
      })
    }
  }

  for (const i of data.inquiries) {
    add(i.received_at ?? i.created_at, inquiryKind(i.kind), [`inquiry_received:${i.id}`], {
      shopIds: present([i.shop_id]), entityId: i.id, actor: "Email",
    })
  }

  for (const v of data.verifications) {
    const shopIds = present([v.shop_id])
    const who = v.shop_id ?? v.id
    add(v.pitched_at, "Pitched to claim the listing", [`pitch:${who}:pitched`], { shopIds, entityId: v.id })
    add(v.verified_at, "Tracker marked verified", [`pitch:${who}:verified`], { shopIds, entityId: v.id })
    add(v.declined_at, "Shop declined", [`pitch:${who}:declined`], { shopIds, entityId: v.id })
  }

  const paidShops = new Set(data.payments.map((p) => p.shop_id))
  for (const p of data.payments) {
    const amount = p.amount_total === null ? "" : ` ($${(p.amount_total / 100).toLocaleString("en-US")})`
    add(p.paid_at, `Featured payment received${amount}`, [`payment:${p.id}`], { shopIds: [p.shop_id], entityId: p.id, actor: "Stripe" })
  }
  for (const s of data.shops.values()) {
    const shopIds = [s.id]
    add(s.free_request_used_at, "Free request used", [`free_request:${s.id}`], { shopIds })
    add(s.verified_at, "Featured activated", [`featured:${s.id}`], { shopIds })
    if (!paidShops.has(s.id)) {
      add(s.featured_payer_at, "Featured payment recorded", [`featured_payer:${s.id}`], { shopIds })
    }
  }

  return items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
}

/* ── Slices ── */

export const recentActivity = (items: TimelineItem[], limit = 30) =>
  items.filter((i) => i.feed && !i.test).slice(0, limit)

export const shopTimeline = (items: TimelineItem[], shopId: string) =>
  items.filter((i) => !i.test && i.shopIds.includes(shopId))

export const golferTimeline = (items: TimelineItem[], key: string) =>
  items.filter((i) => i.golferKey === key)

export const entityTimeline = (items: TimelineItem[], entityId: string) =>
  items.filter((i) => i.entityId === entityId)
