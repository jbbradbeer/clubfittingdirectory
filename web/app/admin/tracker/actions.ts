"use server"

import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { isAdmin } from "@/lib/admin-auth"
import { createAdminClient } from "@/lib/supabase/admin"
import { escapeLikePattern } from "@/lib/supabase/queries/shared"
import { CRM_WRITES_OFF, crmWritesAllowed } from "@/lib/crm/guard"
import { dayET } from "@/lib/crm/dates"
import { looksLikeSameRequest, parseGolferKey, resolveStage } from "@/lib/crm/leads"
import { CLOSED_REASONS, INQUIRY_STATUSES, PITCH_STATUSES, STAGES, isOneOf, labelOf } from "@/lib/crm/types"
import { shopContactFor } from "@/lib/crm/shops"
import { log } from "@/lib/logger"

/**
 * Every write the CRM can make. Rules that hold for all of them:
 *   * admin only, and refused outside production (previews share the live DB);
 *   * one activity-log row per click, written BEFORE the change, because the
 *     database trigger on cfd_leads skips logging a change it finds already
 *     logged by an admin in the last two minutes;
 *   * nothing is ever deleted, no email is sent, and the only site-table
 *     column touched is fitting_requests.crm_hidden_at;
 *   * problems come back as { error }, shown next to the button.
 */

type Result = { error?: string }
type Db = ReturnType<typeof createAdminClient>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NOT_FOUND = "That record wasn't found. Refresh the page and try again."
const NOT_SAVED = "Could not save that. Nothing was changed."
const NOTE_MAX = 4000

const field = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim()

async function crmWrite(name: string, step: (db: Db) => Promise<Result>): Promise<Result | void> {
  if (!(await isAdmin())) redirect("/admin/login")
  if (!crmWritesAllowed()) return { error: CRM_WRITES_OFF }
  try {
    const { error } = await step(createAdminClient())
    if (error) return { error }
  } catch (e) {
    // Message only: a database error object can quote the row, golfer included.
    log.error("admin/crm", `${name} failed`, { message: e instanceof Error ? e.message : "unknown error" })
    return { error: "Something went wrong. Refresh the page to see what was saved." }
  }
  revalidatePath("/admin/tracker", "layout")
}

type NewEvent = {
  entity_type: "lead" | "shop" | "inquiry" | "verification" | "submission"
  entity_id: string
  event_type: string
  cfd_lead_id?: string | null
  fitting_request_id?: string | null
  shop_id?: string | null
  from_value?: string | null
  to_value?: string | null
  /** Short label only. Never note text, golfer details or message text. */
  summary?: string | null
}

/* Logs the change, then makes it. The log is append-only, so if the change
   itself fails a second row says so instead of leaving a false entry. */
async function logThenWrite(
  db: Db, event: NewEvent,
  write: () => PromiseLike<{ data: unknown[] | null; error: { code?: string; message: string } | null }>,
): Promise<{ ok: boolean; code?: string }> {
  const { error: logError } = await db.from("cfd_crm_events").insert({ ...event, actor: "admin" })
  if (logError) {
    log.error("admin/crm", "activity log insert failed", { event: event.event_type, message: logError.message })
    return { ok: false }
  }
  const { data, error } = await write()
  if (!error && data && data.length > 0) return { ok: true }
  if (error) log.error("admin/crm", "change failed", { event: event.event_type, code: error.code, message: error.message })
  await db.from("cfd_crm_events").insert({
    ...event, event_type: "change_not_saved", from_value: null, to_value: null,
    summary: `${event.event_type} did not save`, actor: "admin",
  })
  return { ok: false, code: error?.code }
}

/* ── Golfer requests ── */

const LEAD_FIELDS =
  "id, status, closed_reason, shop_id, shop_name, shop_contact, fitting_request_id, golfer_email, received_at, hidden_at"
const REQUEST_FIELDS =
  "id, status, outcome, shop_id, shop_name, visitor_name, visitor_email, visitor_phone, created_at, crm_hidden_at"

type Lead = {
  id: string; status: string; closed_reason: string | null
  shop_id: string | null; shop_name: string | null; shop_contact: string | null
  fitting_request_id: string | null; golfer_email: string | null; received_at: string; hidden_at: string | null
}
type FormRequest = {
  id: string; status: string; outcome: string | null
  shop_id: string | null; shop_name: string | null
  visitor_name: string; visitor_email: string; visitor_phone: string | null
  created_at: string; crm_hidden_at: string | null
}

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`)
}

async function leadById(db: Db, id: string): Promise<Lead | null> {
  const { data, error } = await db.from("cfd_leads").select(LEAD_FIELDS).eq("id", id).maybeSingle()
  fail("read lead", error)
  return data as Lead | null
}

async function requestById(db: Db, id: string): Promise<FormRequest | null> {
  const { data, error } = await db.from("fitting_requests").select(REQUEST_FIELDS).eq("id", id).maybeSingle()
  fail("read request", error)
  return data as FormRequest | null
}

/** The CRM record that already covers a form request, if there is one. */
async function leadForRequest(db: Db, request: FormRequest): Promise<Lead | null> {
  const linked = await db.from("cfd_leads").select(LEAD_FIELDS).eq("fitting_request_id", request.id).maybeSingle()
  fail("read linked lead", linked.error)
  if (linked.data) return linked.data as Lead
  const { data, error } = await db
    .from("cfd_leads").select(LEAD_FIELDS)
    .is("fitting_request_id", null)
    .ilike("golfer_email", escapeLikePattern(request.visitor_email.trim()))
  fail("read matching leads", error)
  return ((data ?? []) as Lead[]).find((l) => looksLikeSameRequest(l, request)) ?? null
}

/** The form request behind a CRM record, by the same linking rule as the list. */
async function requestForLead(db: Db, lead: Lead): Promise<FormRequest | null> {
  if (lead.fitting_request_id) return requestById(db, lead.fitting_request_id)
  if (!lead.golfer_email) return null
  const { data, error } = await db
    .from("fitting_requests").select(REQUEST_FIELDS)
    .ilike("visitor_email", escapeLikePattern(lead.golfer_email.trim()))
  fail("read matching requests", error)
  return ((data ?? []) as FormRequest[]).find((r) => looksLikeSameRequest(lead, r)) ?? null
}

/**
 * The CRM record for a list row. A request that only exists as a web form gets
 * its record here, as part of the admin's click: the one implicit insert.
 */
async function ensureLead(db: Db, key: string): Promise<Lead | null> {
  const parsed = parseGolferKey(key)
  if (!parsed) return null
  if (parsed.kind === "cfd") return leadById(db, parsed.id)

  const request = await requestById(db, parsed.id)
  if (!request) return null
  const existing = await leadForRequest(db, request)
  if (existing) return existing

  const { data, error } = await db
    .from("cfd_leads")
    .insert({
      received_at: request.created_at,
      golfer_name: request.visitor_name,
      golfer_email: request.visitor_email,
      golfer_phone: request.visitor_phone,
      shop_id: request.shop_id,
      shop_name: request.shop_name,
      status: resolveStage(null, request),
      source: "form",
      fitting_request_id: request.id,
    })
    .select(LEAD_FIELDS)
    .single()
  // Two clicks at once: the other one created it.
  if (error?.code === "23505") return leadForRequest(db, request)
  fail("create lead", error)
  return data as Lead
}

const leadEvent = (lead: Lead) => ({
  entity_type: "lead" as const, entity_id: lead.id, cfd_lead_id: lead.id,
  fitting_request_id: lead.fitting_request_id, shop_id: lead.shop_id,
})

export async function setLeadStage(formData: FormData): Promise<Result | void> {
  return crmWrite("setLeadStage", async (db) => {
    const stage = field(formData, "stage")
    if (!isOneOf(STAGES, stage)) return { error: "Choose a stage from the list." }
    const reason = stage === "closed" ? field(formData, "closed_reason") : null
    if (reason !== null && !isOneOf(CLOSED_REASONS, reason)) return { error: "Choose why it's being closed." }

    const lead = await ensureLead(db, field(formData, "key"))
    if (!lead) return { error: NOT_FOUND }
    const sameStage = lead.status === stage
    if (sameStage && lead.closed_reason === reason) {
      return { error: `It's already in ${labelOf(STAGES, stage)}.` }
    }
    const { ok } = await logThenWrite(
      db,
      sameStage
        ? { ...leadEvent(lead), event_type: "lead_closed_reason_changed", from_value: lead.closed_reason, to_value: reason }
        : { ...leadEvent(lead), event_type: "lead_stage_changed", from_value: lead.status, to_value: stage, summary: reason },
      () => db.from("cfd_leads").update({ status: stage, closed_reason: reason }).eq("id", lead.id).select("id"),
    )
    return ok ? {} : { error: NOT_SAVED }
  })
}

type PickedShop = { id: string; name: string; owner_email: string | null; contact_email: string | null }

async function activeShopBySlug(db: Db, slug: string): Promise<PickedShop | null> {
  if (!/^[a-z0-9-]+$/.test(slug)) return null
  const { data, error } = await db
    .from("shops").select("id, name, owner_email, contact_email").eq("slug", slug).eq("status", "active").maybeSingle()
  fail("read shop", error)
  return data as PickedShop | null
}

export async function setLeadShop(formData: FormData): Promise<Result | void> {
  return crmWrite("setLeadShop", async (db) => {
    const shop = await activeShopBySlug(db, field(formData, "slug"))
    if (!shop) return { error: "Pick an active listing from the search results." }
    const lead = await ensureLead(db, field(formData, "key"))
    if (!lead) return { error: NOT_FOUND }
    if (lead.shop_id === shop.id) return { error: "It's already matched to that shop." }

    const hadShop = Boolean(lead.shop_id || lead.shop_name)
    // Keep the old shop contact in the log (the events table is admin-only), then
    // point shop_contact at the new shop, or clear it if that shop has none.
    const oldContact = lead.shop_contact?.trim()
    const { ok } = await logThenWrite(
      db,
      {
        ...leadEvent(lead), shop_id: shop.id, event_type: "lead_rerouted", from_value: lead.shop_id, to_value: shop.id,
        summary: `Rerouted; previous shop contact: ${oldContact || "none"}`.slice(0, 200),
      },
      () =>
        db
          .from("cfd_leads")
          .update({
            shop_id: shop.id,
            shop_name: shop.name,
            shop_contact: shopContactFor(shop),
            ...(hadShop && { rerouted_from_shop_id: lead.shop_id, rerouted_from_shop_name: lead.shop_name }),
          })
          .eq("id", lead.id)
          .select("id"),
    )
    return ok ? {} : { error: NOT_SAVED }
  })
}

/* Hiding marks a row as a test; it stays in the database and can be shown again.
   A form-only request is marked on itself, so tests never get a CRM record. */
export async function hideLead(formData: FormData): Promise<Result | void> {
  return crmWrite("hideLead", async (db) => {
    const parsed = parseGolferKey(field(formData, "key"))
    if (!parsed) return { error: NOT_FOUND }
    const request = parsed.kind === "fr" ? await requestById(db, parsed.id) : null
    const lead = parsed.kind === "cfd" ? await leadById(db, parsed.id) : request && (await leadForRequest(db, request))
    const now = new Date().toISOString()
    if (lead) {
      const { ok } = await logThenWrite(db, { ...leadEvent(lead), event_type: "lead_hidden" }, () =>
        db.from("cfd_leads").update({ hidden_at: now }).eq("id", lead.id).select("id"))
      return ok ? {} : { error: NOT_SAVED }
    }
    if (!request) return { error: NOT_FOUND }
    const { ok } = await logThenWrite(
      db,
      { entity_type: "lead", entity_id: request.id, fitting_request_id: request.id, shop_id: request.shop_id, event_type: "lead_hidden" },
      () => db.from("fitting_requests").update({ crm_hidden_at: now }).eq("id", request.id).select("id"),
    )
    return ok ? {} : { error: NOT_SAVED }
  })
}

export async function unhideLead(formData: FormData): Promise<Result | void> {
  return crmWrite("unhideLead", async (db) => {
    const parsed = parseGolferKey(field(formData, "key"))
    if (!parsed) return { error: NOT_FOUND }
    let lead = parsed.kind === "cfd" ? await leadById(db, parsed.id) : null
    const request = parsed.kind === "fr" ? await requestById(db, parsed.id) : lead && (await requestForLead(db, lead))
    if (parsed.kind === "fr" && request) lead = await leadForRequest(db, request)
    if (!lead && !request) return { error: NOT_FOUND }
    if (!lead?.hidden_at && !request?.crm_hidden_at) return { error: "It isn't hidden." }

    const { ok } = await logThenWrite(
      db,
      {
        entity_type: "lead", entity_id: (lead ?? request)!.id, event_type: "lead_unhidden",
        cfd_lead_id: lead?.id ?? null, fitting_request_id: request?.id ?? null,
        shop_id: lead?.shop_id ?? request?.shop_id ?? null,
      },
      async () => {
        // Either half can carry the mark, so clear whichever is set.
        let last: { data: unknown[] | null; error: { message: string } | null } = { data: [true], error: null }
        if (lead?.hidden_at) {
          last = await db.from("cfd_leads").update({ hidden_at: null }).eq("id", lead.id).select("id")
        }
        if (!last.error && request?.crm_hidden_at) {
          last = await db.from("fitting_requests").update({ crm_hidden_at: null }).eq("id", request.id).select("id")
        }
        return last
      },
    )
    return ok ? {} : { error: "Could not finish that. Refresh the page and try again." }
  })
}

/* ── Notes ── */

/** Adds a note to a golfer request (key), a shop (shop_id) or an inquiry (inquiry_id). */
export async function addNote(formData: FormData): Promise<Result | void> {
  return crmWrite("addNote", async (db) => {
    const body = field(formData, "body")
    if (!body) return { error: "Write something first." }
    if (body.length > NOTE_MAX) return { error: `Notes can be up to ${NOTE_MAX.toLocaleString()} characters.` }

    const key = field(formData, "key")
    const shopId = field(formData, "shop_id")
    const inquiryId = field(formData, "inquiry_id")
    let target: Partial<Record<"shop_id" | "cfd_lead_id" | "fitting_request_id" | "inquiry_id", string | null>>
    let event: NewEvent
    if (key) {
      const lead = await ensureLead(db, key)
      if (!lead) return { error: NOT_FOUND }
      target = { cfd_lead_id: lead.id, fitting_request_id: lead.fitting_request_id }
      event = { ...leadEvent(lead), event_type: "note_added" }
    } else if (UUID.test(shopId)) {
      const { data, error } = await db.from("shops").select("id").eq("id", shopId).maybeSingle()
      fail("read shop", error)
      if (!data) return { error: NOT_FOUND }
      target = { shop_id: shopId }
      event = { entity_type: "shop", entity_id: shopId, shop_id: shopId, event_type: "note_added" }
    } else if (UUID.test(inquiryId)) {
      const { data, error } = await db.from("cfd_shop_inquiries").select("id, shop_id").eq("id", inquiryId).maybeSingle()
      fail("read inquiry", error)
      if (!data) return { error: NOT_FOUND }
      target = { inquiry_id: inquiryId, shop_id: data.shop_id }
      event = { entity_type: "inquiry", entity_id: inquiryId, shop_id: data.shop_id, event_type: "note_added" }
    } else {
      return { error: NOT_FOUND }
    }
    const { ok } = await logThenWrite(db, event, () =>
      db.from("cfd_crm_notes").insert({ ...target, body, author: "admin" }).select("id"))
    return ok ? {} : { error: "Could not save the note. Please try again." }
  })
}

/* ── Shops ── */

const DO_NOT_PITCH = "do_not_pitch"

/**
 * Sets a shop's pitch status in the tracker (never on the listing itself),
 * creating the tracker row if there isn't one. `status=do_not_pitch` ticks that
 * flag and leaves the status alone. A shop that declined, or is marked do not
 * pitch, can't be set back to pitched from here.
 */
export async function setPitchStatus(formData: FormData): Promise<Result | void> {
  return crmWrite("setPitchStatus", async (db) => {
    const shopId = field(formData, "shop_id")
    const status = field(formData, "status")
    if (status !== DO_NOT_PITCH && !isOneOf(PITCH_STATUSES, status)) return { error: "Choose a status from the list." }
    if (!UUID.test(shopId)) return { error: NOT_FOUND }

    const shopRes = await db.from("shops").select("id, name, city, state_code, claimed_at").eq("id", shopId).maybeSingle()
    fail("read shop", shopRes.error)
    const shop = shopRes.data
    if (!shop) return { error: NOT_FOUND }
    const rowRes = await db.from("cfd_shop_verification").select("id, status, do_not_pitch").eq("shop_id", shopId).maybeSingle()
    fail("read tracker row", rowRes.error)
    const row = rowRes.data

    if (status === "verified" && !shop.claimed_at) {
      return { error: "A shop is verified when its claim is approved. Approve the claim first." }
    }
    if (status === "pitched" && (row?.do_not_pitch || row?.status === "declined")) {
      return { error: "This shop said no, so it can't be marked pitched again." }
    }
    if (status === DO_NOT_PITCH ? row?.do_not_pitch : row?.status === status) {
      return { error: "It's already set to that." }
    }

    const today = dayET(new Date())
    const patch =
      status === DO_NOT_PITCH ? { do_not_pitch: true }
        : {
            status,
            ...(status === "pitched" && { pitched_at: today }),
            ...(status === "declined" && { declined_at: today }),
            ...(status === "verified" && { verified_at: dayET(shop.claimed_at) }),
          }
    const { ok, code } = await logThenWrite(
      db,
      {
        entity_type: "verification", entity_id: row?.id ?? shopId, shop_id: shopId,
        event_type: "pitch_status_changed", from_value: row?.status ?? null, to_value: status,
      },
      () =>
        row
          ? db.from("cfd_shop_verification").update(patch).eq("id", row.id).select("id")
          : db
              .from("cfd_shop_verification")
              .insert({ shop_id: shopId, shop_name: `${shop.name} (${shop.city ?? "?"}, ${shop.state_code ?? "?"})`, ...patch })
              .select("id"),
    )
    if (code === "23505") {
      return { error: "A tracker row for this shop already exists. If it's under \"Not linked to a listing\", link it instead." }
    }
    return ok ? {} : { error: NOT_SAVED }
  })
}

const TRACKER_TABLES = { inquiry: "cfd_shop_inquiries", verification: "cfd_shop_verification" } as const

/** Connects an inquiry or verification row that has no listing to one. */
export async function linkTrackerRowToShop(formData: FormData): Promise<Result | void> {
  return crmWrite("linkTrackerRowToShop", async (db) => {
    const kind = field(formData, "kind")
    const id = field(formData, "id")
    if ((kind !== "inquiry" && kind !== "verification") || !UUID.test(id)) return { error: NOT_FOUND }
    const table = TRACKER_TABLES[kind]
    const shop = await activeShopBySlug(db, field(formData, "slug"))
    if (!shop) return { error: "Pick an active listing from the search results." }

    const { data: row, error } = await db.from(table).select("id, shop_id").eq("id", id).maybeSingle()
    fail("read tracker row", error)
    if (!row) return { error: NOT_FOUND }
    if (row.shop_id) return { error: "This row is already linked to a listing." }
    const taken = "That listing already has its own verification row in the tracker."
    if (kind === "verification") {
      const other = await db.from(table).select("id").eq("shop_id", shop.id).maybeSingle()
      fail("read tracker row", other.error)
      if (other.data) return { error: taken }
    }
    const { ok, code } = await logThenWrite(
      db,
      { entity_type: kind, entity_id: id, shop_id: shop.id, event_type: "linked_to_listing", to_value: shop.id },
      () => db.from(table).update({ shop_id: shop.id }).eq("id", id).is("shop_id", null).select("id"),
    )
    if (code === "23505") return { error: taken }
    return ok ? {} : { error: NOT_SAVED }
  })
}

export async function setInquiryStatus(formData: FormData): Promise<Result | void> {
  return crmWrite("setInquiryStatus", async (db) => {
    const id = field(formData, "id")
    const status = field(formData, "status")
    if (!isOneOf(INQUIRY_STATUSES, status)) return { error: "Choose a status from the list." }
    if (!UUID.test(id)) return { error: NOT_FOUND }
    const { data: row, error } = await db.from("cfd_shop_inquiries").select("id, shop_id, status").eq("id", id).maybeSingle()
    fail("read inquiry", error)
    if (!row) return { error: NOT_FOUND }
    if (row.status === status) return { error: "It's already set to that." }
    const { ok } = await logThenWrite(
      db,
      {
        entity_type: "inquiry", entity_id: id, shop_id: row.shop_id,
        event_type: "inquiry_status_changed", from_value: row.status, to_value: status,
      },
      () => db.from("cfd_shop_inquiries").update({ status }).eq("id", id).select("id"),
    )
    return ok ? {} : { error: NOT_SAVED }
  })
}

/* Links an approved submission that never got its listing recorded (e.g. a
   listing created by hand) to the listing. Only shop_submissions.published_shop_id
   / published_at change; the listing itself is untouched and nothing is deleted. */
export async function linkSubmissionToShop(formData: FormData): Promise<Result | void> {
  return crmWrite("linkSubmissionToShop", async (db) => {
    const id = field(formData, "id")
    if (!UUID.test(id)) return { error: NOT_FOUND }
    const shop = await activeShopBySlug(db, field(formData, "slug"))
    if (!shop) return { error: "Pick an active listing from the search results." }

    const { data: row, error } = await db
      .from("shop_submissions").select("id, review_status, published_shop_id").eq("id", id).maybeSingle()
    fail("read submission", error)
    if (!row) return { error: NOT_FOUND }
    if (row.review_status !== "approved") return { error: "Only approved submissions can be linked." }
    if (row.published_shop_id) return { error: "This submission is already linked to a listing." }

    const { ok } = await logThenWrite(
      db,
      {
        entity_type: "submission", entity_id: id, shop_id: shop.id,
        event_type: "linked_to_listing", to_value: shop.id, summary: `Submission linked to ${shop.name}`,
      },
      () =>
        db
          .from("shop_submissions")
          .update({ published_shop_id: shop.id, published_at: new Date().toISOString() })
          .eq("id", id)
          .eq("review_status", "approved")
          .is("published_shop_id", null)
          .select("id"),
    )
    return ok ? {} : { error: NOT_SAVED }
  })
}
