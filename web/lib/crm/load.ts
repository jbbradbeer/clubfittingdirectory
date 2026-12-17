import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/queries/shared"
import { log } from "@/lib/logger"
import { combineGolfers, type GolferRow } from "@/lib/crm/leads"
import { buildTimeline, type TimelineItem } from "@/lib/crm/timeline"
import type {
  ClaimRow, CrmData, EventRow, InquiryRow, LeadRow, NoteRow, OwnerEditRow, PaymentRow,
  RequestRow, ShopRecord, SubmissionRow, UpdateRow, VerificationRow,
} from "@/lib/crm/types"

/**
 * Reads everything the CRM views are built from. SERVER ONLY, service role:
 * call it only from an admin page that has already checked isAdmin(). The
 * result holds golfer names, emails and phones, so render it in Server
 * Components and never hand it to a client component.
 *
 * Loads whole tables on purpose: these are small (tens of rows), and the rules
 * in lib/crm combine several of them per row.
 */

const SHOP_FIELDS =
  "id,slug,name,city,state_code,status,claimed_at,owner_email,contact_email,free_request_used_at,is_featured,listing_tier,verified_at,verified_expires_at,verified_plan,featured_payer_email,featured_payer_at,created_at"

const IDS_PER_QUERY = 100

export interface Crm {
  data: CrmData
  golfers: GolferRow[]
  timeline: TimelineItem[]
  errors: string[]
  now: Date
}

export async function loadCrm({ shopId }: { shopId?: string } = {}): Promise<Crm> {
  const supabase = createAdminClient()
  const errors: string[] = []

  /* One failed table must not blank the page, but it must be visible. */
  const read = async <Row>(table: string, columns: string): Promise<Row[]> => {
    try {
      return await fetchAllRows<Row>(
        () => supabase.from(table).select(columns).order("id", { ascending: true }).returns<Row[]>(),
      )
    } catch (e) {
      const message = (e as { message?: string } | null)?.message ?? "unknown error"
      log.error("admin/crm", "could not load a table", { table, message })
      errors.push(`${table}: ${message}`)
      return []
    }
  }

  const [leadRows, requests, claims, submissions, updates, ownerEdits, inquiries, verifications, payments, events, notes] =
    await Promise.all([
      read<Omit<LeadRow, "thread_count"> & { gmail_thread_ids: string[] | null }>(
        "cfd_leads",
        "id,ref,received_at,golfer_name,golfer_email,golfer_phone,golfer_location,request_summary,shop_id,shop_name,rerouted_from_shop_id,rerouted_from_shop_name,status,last_activity_on,source,notes,fitting_request_id,closed_reason,hidden_at,gmail_thread_ids",
      ),
      read<RequestRow>(
        "fitting_requests",
        "id,shop_id,shop_name,visitor_name,visitor_email,visitor_phone,fitting_type,preferred_date,preferred_time,notes,status,created_at,notified_at,shop_sent_at,owner_forwarded_at,outcome,outcome_at,crm_hidden_at",
      ),
      read<ClaimRow>("shop_claims", "id,shop_id,claimant_name,claimant_role,claimant_email,review_status,created_at"),
      read<SubmissionRow>("shop_submissions", "id,name,city,state_code,review_status,published_shop_id,published_at,created_at"),
      read<UpdateRow>("listing_update_requests", "id,shop_id,requester_name,review_status,created_at"),
      read<OwnerEditRow>("owner_edit_batches", "id,shop_id,kind,review_status,reviewed_at,created_at"),
      read<InquiryRow>(
        "cfd_shop_inquiries",
        "id,shop_id,shop_name,contact_name,kind,summary,status,received_at,last_activity_on,notes,created_at",
      ),
      read<VerificationRow>(
        "cfd_shop_verification",
        "id,shop_id,shop_name,status,do_not_pitch,pitched_at,verified_at,declined_at,notes",
      ),
      read<PaymentRow>("shop_payments", "id,shop_id,amount_total,paid_at"),
      read<EventRow>(
        "cfd_crm_events",
        "id,occurred_at,entity_type,entity_id,cfd_lead_id,fitting_request_id,shop_id,event_type,from_value,to_value,summary,actor",
      ),
      read<NoteRow>(
        "cfd_crm_notes",
        "id,shop_id,cfd_lead_id,fitting_request_id,inquiry_id,body,author,supersedes,created_at",
      ),
    ])

  const leads = leadRows.map(({ gmail_thread_ids, ...l }): LeadRow => ({ ...l, thread_count: gmail_thread_ids?.length ?? 0 }))

  // Shops referenced by any of the above, plus every claimed / free-request /
  // Featured shop. Not the whole directory.
  const ids = new Set<string>()
  const want = (id: string | null | undefined) => { if (id) ids.add(id) }
  want(shopId)
  for (const l of leads) { want(l.shop_id); want(l.rerouted_from_shop_id) }
  for (const row of [...requests, ...claims, ...updates, ...ownerEdits, ...inquiries, ...verifications, ...payments, ...events, ...notes]) {
    want(row.shop_id)
  }
  for (const s of submissions) want(s.published_shop_id)
  for (const e of events) if (e.event_type === "lead_rerouted") { want(e.from_value); want(e.to_value) }

  const shops = new Map<string, ShopRecord>()
  const idList = [...ids]
  const chunks = Array.from({ length: Math.ceil(idList.length / IDS_PER_QUERY) }, (_, i) =>
    idList.slice(i * IDS_PER_QUERY, (i + 1) * IDS_PER_QUERY),
  )
  try {
    const results = await Promise.all([
      fetchAllRows<ShopRecord>(() =>
        supabase
          .from("shops")
          .select(SHOP_FIELDS)
          .or("claimed_at.not.is.null,free_request_used_at.not.is.null,featured_payer_at.not.is.null,is_featured.eq.true,listing_tier.eq.featured")
          .order("id", { ascending: true })
          .returns<ShopRecord[]>(),
      ),
      ...chunks.map((chunk) =>
        fetchAllRows<ShopRecord>(() =>
          supabase.from("shops").select(SHOP_FIELDS).in("id", chunk).order("id", { ascending: true }).returns<ShopRecord[]>(),
        ),
      ),
    ])
    for (const s of results.flat()) shops.set(s.id, s)
  } catch (e) {
    const message = (e as { message?: string } | null)?.message ?? "unknown error"
    log.error("admin/crm", "could not load shops", { message })
    errors.push(`shops: ${message}`)
  }

  const data: CrmData = {
    leads, requests, shops, claims, submissions, updates, ownerEdits, inquiries, verifications, payments, events, notes,
  }
  const now = new Date()
  const golfers = combineGolfers(data, now)
  return { data, golfers, timeline: buildTimeline(data, golfers), errors, now }
}
