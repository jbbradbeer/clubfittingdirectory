import type {
  ClaimRow, CrmData, EventRow, InquiryRow, LeadRow, NoteRow, RequestRow, ShopRecord, SubmissionRow, UpdateRow, VerificationRow,
} from "@/lib/crm/types"

/** Made-up CRM rows for unit tests. Every person, shop and address is fictional. */

/** A valid-looking id from a small number: uid(7) → 00000000-0000-4000-8000-000000000007 */
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

export const NOW = new Date("2026-06-20T16:00:00Z") // noon in New York

export const lead = (o: Partial<LeadRow> = {}): LeadRow => ({
  id: uid(1), ref: "L01", received_at: "2026-06-18T14:00:00Z", golfer_name: "Golfer A", golfer_email: "a@example.test",
  golfer_phone: null, golfer_location: "Sampletown, OH", request_summary: "Full bag fitting", shop_id: uid(101),
  shop_name: "Shop One", rerouted_from_shop_id: null, rerouted_from_shop_name: null, status: "new",
  last_activity_on: null, source: "email", notes: null, fitting_request_id: null, closed_reason: null, hidden_at: null,
  thread_count: 1, ...o,
})

export const request = (o: Partial<RequestRow> = {}): RequestRow => ({
  id: uid(51), shop_id: uid(101), shop_name: "Shop One", visitor_name: "Golfer A", visitor_email: "a@example.test",
  visitor_phone: null, fitting_type: "driver", preferred_date: null, preferred_time: null, notes: null, status: "new",
  created_at: "2026-06-18T13:00:00Z", notified_at: null, shop_sent_at: null, owner_forwarded_at: null, outcome: null,
  outcome_at: null, crm_hidden_at: null, ...o,
})

export const shop = (o: Partial<ShopRecord> = {}): ShopRecord => ({
  id: uid(101), slug: "shop-one", name: "Shop One", city: "Sampletown", state_code: "OH", status: "active",
  claimed_at: null, owner_email: null, contact_email: null, free_request_used_at: null, is_featured: false,
  listing_tier: "free", verified_at: null, verified_expires_at: null, verified_plan: null, featured_payer_email: null,
  featured_payer_at: null, created_at: "2026-01-01T00:00:00Z", ...o,
})

export const claim = (o: Partial<ClaimRow> = {}): ClaimRow => ({
  id: uid(201), shop_id: uid(101), claimant_name: "Owner A", claimant_role: "Owner", claimant_email: "owner@example.test",
  review_status: "new", created_at: "2026-06-10T12:00:00Z", ...o,
})

export const submission = (o: Partial<SubmissionRow> = {}): SubmissionRow => ({
  id: uid(301), name: "Shop Nine", city: "Sampletown", state_code: "OH", review_status: "new", published_shop_id: null,
  published_at: null, created_at: "2026-06-11T12:00:00Z", ...o,
})

export const update = (o: Partial<UpdateRow> = {}): UpdateRow => ({
  id: uid(401), shop_id: uid(101), requester_name: "Owner A", review_status: "new", created_at: "2026-06-12T12:00:00Z", ...o,
})

export const inquiry = (o: Partial<InquiryRow> = {}): InquiryRow => ({
  id: uid(501), shop_id: uid(101), shop_name: "Shop One", contact_name: null, kind: "listing", summary: null, status: "open",
  received_at: "2026-06-01T12:00:00Z", last_activity_on: null, notes: null, created_at: "2026-06-01T12:00:00Z", ...o,
})

export const verification = (o: Partial<VerificationRow> = {}): VerificationRow => ({
  id: uid(601), shop_id: uid(101), shop_name: "Shop One (Sampletown, OH)", status: "unknown", do_not_pitch: false,
  pitched_at: null, verified_at: null, declined_at: null, notes: null, ...o,
})

export const event = (o: Partial<EventRow> = {}): EventRow => ({
  id: uid(701), occurred_at: "2026-06-19T12:00:00Z", entity_type: "lead", entity_id: null, cfd_lead_id: null,
  fitting_request_id: null, shop_id: null, event_type: "note_added", from_value: null, to_value: null, summary: null,
  actor: "admin", ...o,
})

export const note = (o: Partial<NoteRow> = {}): NoteRow => ({
  id: uid(801), shop_id: null, cfd_lead_id: null, fitting_request_id: null, inquiry_id: null, body: "A note",
  author: "admin", supersedes: null, created_at: "2026-06-19T12:00:00Z", ...o,
})

export const crm = ({ shops = [], ...o }: Partial<Omit<CrmData, "shops">> & { shops?: ShopRecord[] } = {}): CrmData => ({
  leads: [], requests: [], claims: [], submissions: [], updates: [], ownerEdits: [], inquiries: [], verifications: [],
  payments: [], events: [], notes: [], ...o, shops: new Map(shops.map((s) => [s.id, s])),
})
