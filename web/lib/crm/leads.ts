import { FITTING_LABELS } from "@/lib/crm/labels"
import { dayET, daysSince, daysUntil, fmtDay, latest } from "@/lib/crm/dates"
import { searchMatcher } from "@/lib/crm/search"
import {
  STAGES, isOneOf,
  type CrmData, type LeadRow, type RequestRow, type ShopRecord, type Stage,
} from "@/lib/crm/types"

/**
 * One row per golfer request, whichever way it arrived: the web form
 * (fitting_requests), email (cfd_leads), or both.
 */

const LINK_WINDOW_MS = 3 * 24 * 60 * 60 * 1000
export const STALE_DAYS = 7
const PREFERRED_DATE_DAYS = 3

export const GOLFER_SOURCES = [
  { value: "form", label: "Form" },
  { value: "email", label: "Email" },
  { value: "both", label: "Form + email" },
] as const
export type GolferSource = (typeof GOLFER_SOURCES)[number]["value"]

export interface GolferRow {
  /** `cfd:<cfd_leads.id>` when the CRM has a record, else `fr:<fitting_requests.id>`. */
  key: string
  lead: LeadRow | null
  request: RequestRow | null
  ref: string
  receivedAt: string
  name: string
  email: string | null
  phone: string | null
  location: string | null
  shopId: string | null
  shopName: string | null
  reroutedFromId: string | null
  reroutedFromName: string | null
  summary: string
  stage: Stage
  closedReason: string | null
  /** Shop used its free request and isn't Featured, so delivery is on hold. */
  held: boolean
  source: GolferSource
  /** "marked" = hidden by an admin; "auto" = looks like one of our own tests. */
  hidden: "marked" | "auto" | null
  open: boolean
  lastActivity: string
  stale: boolean
}

/* ── Linking ── */

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase()

const gap = (lead: Pick<LeadRow, "received_at">, request: Pick<RequestRow, "created_at">) =>
  Math.abs(Date.parse(lead.received_at) - Date.parse(request.created_at))

/** The stand-in link for rows without fitting_request_id: same email, within 3 days. */
export function looksLikeSameRequest(
  lead: Pick<LeadRow, "golfer_email" | "received_at">,
  request: Pick<RequestRow, "visitor_email" | "created_at">,
): boolean {
  const email = norm(lead.golfer_email)
  return email !== "" && email === norm(request.visitor_email) && gap(lead, request) <= LINK_WINDOW_MS
}

/** lead id → its form request. One-to-one; explicit links win, then the closest in time. */
function linkLeads(leads: LeadRow[], requests: RequestRow[]): Map<string, RequestRow> {
  const byId = new Map(requests.map((r) => [r.id, r]))
  const links = new Map<string, RequestRow>()
  const taken = new Set<string>()
  for (const lead of leads) {
    if (!lead.fitting_request_id) continue
    taken.add(lead.fitting_request_id)
    const request = byId.get(lead.fitting_request_id)
    if (request) links.set(lead.id, request)
  }
  const candidates = leads
    .filter((l) => !l.fitting_request_id)
    .flatMap((lead) =>
      requests
        .filter((r) => !taken.has(r.id) && looksLikeSameRequest(lead, r))
        .map((request) => ({ lead, request, gap: gap(lead, request) })),
    )
    .sort((a, b) => a.gap - b.gap || a.request.id.localeCompare(b.request.id))
  for (const { lead, request } of candidates) {
    if (links.has(lead.id) || taken.has(request.id)) continue
    links.set(lead.id, request)
    taken.add(request.id)
  }
  return links
}

/* ── Stage ── */

const FORM_STAGE: Record<string, Stage> = {
  new: "new",
  held_payment: "new",
  contacted: "intro_sent",
  booked: "fitting_booked",
  closed: "closed",
}

/** The CRM record's stage wins; the form status only counts when there isn't one. */
export function resolveStage(
  lead: Pick<LeadRow, "status"> | null,
  request: Pick<RequestRow, "status" | "outcome"> | null,
): Stage {
  if (lead) return isOneOf(STAGES, lead.status) ? (lead.status as Stage) : "new"
  if (!request) return "new"
  if (request.outcome === "booked") return "fitting_booked"
  return FORM_STAGE[request.status] ?? "new"
}

/* ── Our own test requests ── */

const isTestName = (name: string | null) => /^\s*test\b/i.test(name ?? "")

/**
 * Requests that are our own tests: the shop name starts with "TEST", or the
 * golfer email is the one those TEST rows were sent from. The address is read
 * from the data so it never has to be written down in this public repo.
 */
export function findTestRequests(
  requests: Pick<RequestRow, "id" | "shop_name" | "visitor_email">[],
): Set<string> {
  const testEmails = new Set(
    requests.filter((r) => isTestName(r.shop_name)).map((r) => norm(r.visitor_email)),
  )
  return new Set(
    requests
      .filter((r) => isTestName(r.shop_name) || testEmails.has(norm(r.visitor_email)))
      .map((r) => r.id),
  )
}

/* ── Combining ── */

function matchedShop(lead: LeadRow | null, request: RequestRow | null) {
  const form = { shopId: request?.shop_id ?? null, shopName: request?.shop_name ?? null }
  if (!lead || (!lead.shop_id && !lead.shop_name)) return form
  if (lead.shop_id) return { shopId: lead.shop_id, shopName: lead.shop_name }
  // A shop typed by name only: borrow the form's link when it's the same shop.
  return {
    shopId: norm(lead.shop_name) === norm(form.shopName) ? form.shopId : null,
    shopName: lead.shop_name,
  }
}

function summarize(lead: LeadRow | null, request: RequestRow | null): string {
  if (lead?.request_summary) return lead.request_summary
  if (!request) return "—"
  const type = FITTING_LABELS[request.fitting_type ?? ""] ?? "Fitting"
  if (!request.preferred_date) return type
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(request.preferred_date)
  return `${type}, prefers ${isDate ? fmtDay(request.preferred_date) : request.preferred_date}`
}

function sourceOf(lead: LeadRow | null, request: RequestRow | null): GolferSource {
  if (!lead) return "form"
  // A record the CRM created from a form request has no email side to it.
  const formOnly = lead.source === "form" && lead.thread_count === 0
  if (request) return formOnly ? "form" : "both"
  return lead.source === "form" ? "form" : "email"
}

function refOf(lead: LeadRow | null, request: RequestRow | null): string {
  if (lead?.ref) return lead.ref
  if (request) return `F-${request.id.slice(0, 6)}`
  return `E-${lead!.id.slice(0, 6)}`
}

const byReceived = (a: GolferRow, b: GolferRow) =>
  Date.parse(b.receivedAt) - Date.parse(a.receivedAt) || a.key.localeCompare(b.key)

/** Every golfer request once, newest first, hidden ones included (and marked). */
export function combineGolfers(
  data: Pick<CrmData, "leads" | "requests" | "events" | "notes">,
  now: Date,
): GolferRow[] {
  const links = linkLeads(data.leads, data.requests)
  const tests = findTestRequests(data.requests)

  // Latest event or note per lead id and per form request id.
  const touched = new Map<string, string | null>()
  const touch = (id: string | null, at: string) => {
    if (id) touched.set(id, latest([touched.get(id), at]))
  }
  for (const e of data.events) {
    touch(e.cfd_lead_id, e.occurred_at)
    touch(e.fitting_request_id, e.occurred_at)
  }
  for (const n of data.notes) {
    touch(n.cfd_lead_id, n.created_at)
    touch(n.fitting_request_id, n.created_at)
  }

  const build = (lead: LeadRow | null, request: RequestRow | null): GolferRow => {
    const stage = resolveStage(lead, request)
    const open = stage === "new" || stage === "intro_sent"
    const receivedAt = lead?.received_at ?? request!.created_at
    const lastActivity =
      latest([
        receivedAt,
        lead?.last_activity_on,
        lead && touched.get(lead.id),
        request && touched.get(request.id),
        request?.outcome_at,
        request?.shop_sent_at,
        request?.owner_forwarded_at,
      ]) ?? receivedAt
    const marked = Boolean(lead?.hidden_at || request?.crm_hidden_at)
    const auto = request !== null && tests.has(request.id)
    return {
      key: lead ? `cfd:${lead.id}` : `fr:${request!.id}`,
      lead,
      request,
      ref: refOf(lead, request),
      receivedAt,
      name: lead?.golfer_name ?? request!.visitor_name,
      email: lead?.golfer_email ?? request?.visitor_email ?? null,
      phone: lead?.golfer_phone ?? request?.visitor_phone ?? null,
      location: lead?.golfer_location ?? null,
      ...matchedShop(lead, request),
      reroutedFromId: lead?.rerouted_from_shop_id ?? null,
      reroutedFromName: lead?.rerouted_from_shop_name ?? null,
      summary: summarize(lead, request),
      stage,
      closedReason: stage === "closed" ? lead?.closed_reason ?? null : null,
      held: request?.status === "held_payment",
      source: sourceOf(lead, request),
      hidden: marked ? "marked" : auto ? "auto" : null,
      open,
      lastActivity,
      stale: open && daysSince(lastActivity, now) >= STALE_DAYS,
    }
  }

  const linkedRequests = new Set([...links.values()].map((r) => r.id))
  return [
    ...data.leads.map((lead) => build(lead, links.get(lead.id) ?? null)),
    ...data.requests.filter((r) => !linkedRequests.has(r.id)).map((r) => build(null, r)),
  ].sort(byReceived)
}

/** Open request whose preferred date is close or already gone. Null when it isn't an issue. */
export function preferredDateFlag(row: GolferRow, now: Date): string | null {
  if (!row.open) return null
  const days = daysUntil(row.request?.preferred_date ?? null, now)
  if (days === null || days > PREFERRED_DATE_DAYS) return null
  if (days < 0) return "preferred date has passed"
  if (days === 0) return "preferred date is today"
  return `preferred date in ${days} day${days === 1 ? "" : "s"}`
}

/* ── URL keys ── */

const KEY = /^(cfd|fr):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export function parseGolferKey(key: string): { kind: "cfd" | "fr"; id: string } | null {
  const m = KEY.exec(key)
  return m ? { kind: m[1] as "cfd" | "fr", id: m[2] } : null
}

/** Finds a row by key. An old `fr:` link still resolves once the request has a CRM record. */
export function findGolfer(rows: GolferRow[], key: string): GolferRow | null {
  const parsed = parseGolferKey(key)
  if (!parsed) return null
  return rows.find((r) => (parsed.kind === "cfd" ? r.lead?.id : r.request?.id) === parsed.id) ?? null
}

export const golferHref = (key: string) => `/admin/tracker/golfers/${encodeURIComponent(key)}`

/* ── Filters, search, sort ── */

export interface GolferFilters {
  q?: string
  stages?: string[]
  closedReason?: string
  source?: string
  state?: string
  shop?: string
  from?: string
  to?: string
  stale?: boolean
  held?: boolean
  showHidden?: boolean
  sort?: string
}

const stageIndex = (s: Stage) => STAGES.findIndex((x) => x.value === s)

export function filterGolfers(
  rows: GolferRow[],
  f: GolferFilters,
  shops: Map<string, ShopRecord>,
): { rows: GolferRow[]; stageCounts: Record<Stage, number> } {
  const matches = searchMatcher(f.q)
  const base = rows.filter((r) => {
    const shop = r.shopId ? shops.get(r.shopId) : undefined
    if (r.hidden && !f.showHidden) return false
    if (f.source && r.source !== f.source) return false
    if (f.state && shop?.state_code !== f.state) return false
    if (f.shop && r.shopId !== f.shop && r.reroutedFromId !== f.shop) return false
    if (f.from && dayET(r.receivedAt) < f.from) return false
    if (f.to && dayET(r.receivedAt) > f.to) return false
    if (f.stale && !r.stale) return false
    if (f.held && !r.held) return false
    if (f.closedReason && r.closedReason !== f.closedReason) return false
    return !matches || matches([r.name, r.email, r.ref, r.shopName, shop?.name])
  })

  // Counts ignore the stage filter itself, so each pill shows what it would add.
  const stageCounts: Record<Stage, number> = { new: 0, intro_sent: 0, fitting_booked: 0, closed: 0 }
  for (const r of base) stageCounts[r.stage] += 1

  const picked = f.stages?.length ? base.filter((r) => f.stages!.includes(r.stage)) : base
  const sorted = [...picked].sort((a, b) => {
    if (f.sort === "activity") return Date.parse(b.lastActivity) - Date.parse(a.lastActivity) || byReceived(a, b)
    if (f.sort === "stage") return stageIndex(a.stage) - stageIndex(b.stage) || byReceived(a, b)
    return byReceived(a, b)
  })
  return { rows: sorted, stageCounts }
}
