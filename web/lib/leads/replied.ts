/**
 * Record that the founder replied to a fitting-request email, and list
 * leads that have sat in "new" for more than 24 hours.
 *
 * Status only moves forward (new → contacted). Already contacted, booked,
 * or closed leads are left as they are (idempotent). Matching prefers a
 * stored email or Gmail id, then golfer email + shop (newest open lead).
 */
import { isValidEmail } from "@/lib/api/validation"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUS_RANK: Record<string, number> = { new: 0, contacted: 1, booked: 2, closed: 3 }
const OPEN = new Set(["new", "contacted"])
export const OVERDUE_AFTER_MS = 24 * 60 * 60 * 1000

export type ReplyMatchInput = {
  leadId?: string
  visitorEmail?: string
  shopName?: string
  shopSlug?: string
  gmailThreadId?: string
  messageId?: string
}

export type LeadMatchRow = {
  id: string
  status: string
  visitor_email: string
  shop_name: string | null
  shop_slug: string | null
  created_at: string
  notify_message_id: string | null
  notify_rfc_message_id: string | null
  gmail_thread_id: string | null
  replied_at: string | null
}

export type MarkRepliedInput = ReplyMatchInput & { repliedAt?: string }

export type MarkRepliedResult =
  | { ok: true; leadId: string; previousStatus: string; status: string; changed: boolean }
  | { ok: false; error: string; http: 400 | 404 | 500 }

export type OverdueLead = {
  id: string
  visitor_name: string
  visitor_email: string
  shop_name: string | null
  shop_slug: string | null
  created_at: string
  hours_old: number
}

const SELECT_MATCH =
  "id, status, visitor_email, shop_name, shop_slug, created_at, notify_message_id, notify_rfc_message_id, gmail_thread_id, replied_at"

/** RFC Message-ID we set on the outbound lead email so a reply can be matched. */
export function leadRfcMessageId(leadId: string): string {
  return `<lead-${leadId}@mail.clubfittingdirectory.com>`
}

export function normalizeMessageId(value: string): string {
  return value.trim().replace(/^<|>$/g, "").toLowerCase()
}

export function emailsEqual(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function shopsEqual(
  lead: { shop_name: string | null; shop_slug: string | null },
  input: { shopName?: string; shopSlug?: string },
): boolean {
  const slug = input.shopSlug?.trim().toLowerCase()
  if (slug && lead.shop_slug?.trim().toLowerCase() === slug) return true
  const name = input.shopName?.trim().toLowerCase()
  if (name && lead.shop_name?.trim().toLowerCase() === name) return true
  return false
}

export function isOverdueNew(status: string, createdAt: string, now: Date = new Date()): boolean {
  if (status !== "new") return false
  const created = new Date(createdAt).getTime()
  if (Number.isNaN(created)) return false
  return now.getTime() - created >= OVERDUE_AFTER_MS
}

export function overdueCutoffIso(now: Date = new Date()): string {
  return new Date(now.getTime() - OVERDUE_AFTER_MS).toISOString()
}

export function hoursOld(createdAt: string, now: Date = new Date()): number {
  const created = new Date(createdAt).getTime()
  if (Number.isNaN(created)) return 0
  return Math.max(0, Math.floor((now.getTime() - created) / 3_600_000))
}

/** True when moving `from` → `to` is forward or a no-op, never a step back. */
export function isForwardOrSame(from: string, to: string): boolean {
  const a = STATUS_RANK[from]
  const b = STATUS_RANK[to]
  if (a === undefined || b === undefined) return false
  return b >= a
}

/** new → contacted. Any later status is kept. */
export function statusAfterReply(current: string): { status: string; changed: boolean } {
  if (current === "new") return { status: "contacted", changed: true }
  return { status: current, changed: false }
}

/**
 * Pick the lead a reply belongs to. Preference:
 *   1. exact lead id
 *   2. stored Gmail thread id
 *   3. stored Resend id or RFC Message-ID
 *   4. golfer email + shop, newest still-open lead (new before contacted)
 */
export function matchLead(leads: LeadMatchRow[], input: ReplyMatchInput): LeadMatchRow | null {
  if (input.leadId && UUID_RE.test(input.leadId)) {
    const hit = leads.find((l) => l.id === input.leadId)
    if (hit) return hit
  }
  const thread = input.gmailThreadId?.trim()
  if (thread) {
    const hit = leads.find((l) => l.gmail_thread_id && l.gmail_thread_id === thread)
    if (hit) return hit
  }
  const mid = input.messageId ? normalizeMessageId(input.messageId) : ""
  if (mid) {
    const hit = leads.find((l) => {
      const a = l.notify_message_id ? normalizeMessageId(l.notify_message_id) : ""
      const b = l.notify_rfc_message_id ? normalizeMessageId(l.notify_rfc_message_id) : ""
      return a === mid || b === mid
    })
    if (hit) return hit
  }
  const email = input.visitorEmail?.trim()
  const hasShop = Boolean(input.shopName?.trim() || input.shopSlug?.trim())
  if (email && hasShop) {
    const open = leads
      .filter((l) => emailsEqual(l.visitor_email, email) && shopsEqual(l, input) && OPEN.has(l.status))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "new" ? -1 : 1
        return b.created_at.localeCompare(a.created_at)
      })
    if (open[0]) return open[0]
  }
  return null
}

export function parseReplyInput(body: Record<string, unknown>): { input: MarkRepliedInput } | { error: string } {
  const str = (key: string, max: number): string =>
    typeof body[key] === "string" ? body[key].trim().slice(0, max) : ""

  const leadId = str("lead_id", 40)
  const visitorEmail = str("visitor_email", 200)
  const shopName = str("shop_name", 200)
  const shopSlug = str("shop_slug", 200)
  const gmailThreadId = str("gmail_thread_id", 128)
  const messageId = str("message_id", 300)
  const repliedAt = str("replied_at", 40)

  if (leadId && !UUID_RE.test(leadId)) return { error: "lead_id must be a UUID." }
  if (visitorEmail && !isValidEmail(visitorEmail)) return { error: "visitor_email is not a valid email." }
  if (repliedAt && Number.isNaN(Date.parse(repliedAt))) return { error: "replied_at must be an ISO timestamp." }

  const hasId = Boolean(leadId || gmailThreadId || messageId)
  const hasFallback = Boolean(visitorEmail && (shopName || shopSlug))
  if (!hasId && !hasFallback) {
    return { error: "Provide lead_id, a message or Gmail thread id, or visitor_email plus shop_name or shop_slug." }
  }

  return {
    input: {
      leadId: leadId || undefined,
      visitorEmail: visitorEmail || undefined,
      shopName: shopName || undefined,
      shopSlug: shopSlug || undefined,
      gmailThreadId: gmailThreadId || undefined,
      messageId: messageId || undefined,
      repliedAt: repliedAt || undefined,
    },
  }
}

async function adminClient() {
  // Lazy so unit tests can import the matchers without a live Supabase env.
  const { createAdminClient } = await import("@/lib/supabase/admin")
  return createAdminClient()
}

async function loadCandidates(input: MarkRepliedInput): Promise<{ rows: LeadMatchRow[]; error?: string }> {
  const supabase = await adminClient()
  const rows: LeadMatchRow[] = []
  const seen = new Set<string>()
  const push = (data: LeadMatchRow[] | null) => {
    for (const row of data ?? []) {
      if (!seen.has(row.id)) {
        seen.add(row.id)
        rows.push(row)
      }
    }
  }

  if (input.leadId && UUID_RE.test(input.leadId)) {
    const { data, error } = await supabase.from("fitting_requests").select(SELECT_MATCH).eq("id", input.leadId)
    if (error) return { rows: [], error: error.message }
    push(data as LeadMatchRow[] | null)
  }
  if (input.gmailThreadId) {
    const { data, error } = await supabase
      .from("fitting_requests")
      .select(SELECT_MATCH)
      .eq("gmail_thread_id", input.gmailThreadId)
    if (error) return { rows: [], error: error.message }
    push(data as LeadMatchRow[] | null)
  }
  if (input.messageId) {
    const mid = input.messageId.trim()
    const bare = mid.replace(/^<|>$/g, "")
    const wrapped = mid.startsWith("<") ? mid : `<${bare}>`
    // Separate eq lookups so a Message-ID's < > @ never break a PostgREST or-filter.
    for (const [column, value] of [
      ["notify_message_id", mid],
      ["notify_message_id", bare],
      ["notify_rfc_message_id", mid],
      ["notify_rfc_message_id", wrapped],
      ["notify_rfc_message_id", bare],
    ] as const) {
      const { data, error } = await supabase.from("fitting_requests").select(SELECT_MATCH).eq(column, value)
      if (error) return { rows: [], error: error.message }
      push(data as LeadMatchRow[] | null)
    }
  }
  if (input.visitorEmail && (input.shopName || input.shopSlug)) {
    // Pull recent rows for this address, then match the shop in JS so LIKE
    // wildcards in an email can never widen the search.
    const { data, error } = await supabase
      .from("fitting_requests")
      .select(SELECT_MATCH)
      .ilike("visitor_email", input.visitorEmail.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_"))
      .order("created_at", { ascending: false })
      .limit(25)
    if (error) return { rows: [], error: error.message }
    push(data as LeadMatchRow[] | null)
  }
  return { rows }
}

export async function markLeadReplied(input: MarkRepliedInput): Promise<MarkRepliedResult> {
  const { rows, error } = await loadCandidates(input)
  if (error) return { ok: false, error: "Could not look up that lead.", http: 500 }
  const lead = matchLead(rows, input)
  if (!lead) return { ok: false, error: "No matching lead.", http: 404 }

  const next = statusAfterReply(lead.status)
  if (!isForwardOrSame(lead.status, next.status)) {
    return { ok: false, error: "Refusing to move a lead backward.", http: 500 }
  }

  const nowIso = input.repliedAt ? new Date(input.repliedAt).toISOString() : new Date().toISOString()
  const patch: Record<string, unknown> = {}
  if (next.changed) patch.status = next.status
  if (!lead.replied_at) patch.replied_at = nowIso
  if (input.gmailThreadId && !lead.gmail_thread_id) patch.gmail_thread_id = input.gmailThreadId

  if (Object.keys(patch).length === 0) {
    return { ok: true, leadId: lead.id, previousStatus: lead.status, status: lead.status, changed: false }
  }

  const supabase = await adminClient()
  let query = supabase.from("fitting_requests").update(patch).eq("id", lead.id)
  // Only the status change is conditional; ids and replied_at may still be
  // filled in on a later, already-contacted lead.
  if (next.changed) query = query.eq("status", "new")
  let { data, error: updateError } = await query.select("id, status")
  // A unique thread-id conflict means that thread is already on another lead.
  // Still try to move THIS lead forward without attaching the thread.
  if (updateError && patch.gmail_thread_id) {
    delete patch.gmail_thread_id
    if (Object.keys(patch).length === 0) {
      return { ok: true, leadId: lead.id, previousStatus: lead.status, status: lead.status, changed: false }
    }
    let retry = supabase.from("fitting_requests").update(patch).eq("id", lead.id)
    if (next.changed) retry = retry.eq("status", "new")
    const retried = await retry.select("id, status")
    data = retried.data
    updateError = retried.error
  }
  if (updateError) return { ok: false, error: "Could not update that lead.", http: 500 }

  if (next.changed && !data?.length) {
    // Lost a race: someone else already moved it. Treat as idempotent.
    const { data: current } = await supabase
      .from("fitting_requests")
      .select("status")
      .eq("id", lead.id)
      .maybeSingle()
    const status = (current as { status?: string } | null)?.status ?? lead.status
    return { ok: true, leadId: lead.id, previousStatus: lead.status, status, changed: false }
  }

  return {
    ok: true,
    leadId: lead.id,
    previousStatus: lead.status,
    status: next.changed ? next.status : lead.status,
    changed: next.changed,
  }
}

export async function listOverdueLeads(now: Date = new Date()): Promise<{ leads: OverdueLead[]; error?: string }> {
  const cutoff = new Date(now.getTime() - OVERDUE_AFTER_MS).toISOString()
  const { data, error } = await (await adminClient())
    .from("fitting_requests")
    .select("id, visitor_name, visitor_email, shop_name, shop_slug, created_at, status")
    .eq("status", "new")
    .lt("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(100)
  if (error) return { leads: [], error: error.message }
  const leads = (data ?? []).map((row) => ({
    id: row.id as string,
    visitor_name: row.visitor_name as string,
    visitor_email: row.visitor_email as string,
    shop_name: (row.shop_name as string | null) ?? null,
    shop_slug: (row.shop_slug as string | null) ?? null,
    created_at: row.created_at as string,
    hours_old: hoursOld(row.created_at as string, now),
  }))
  return { leads }
}
