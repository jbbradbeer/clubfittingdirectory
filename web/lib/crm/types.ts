/**
 * Row shapes and fixed lists for the admin CRM (Tracker tab, migrations 028 +
 * 032). Pure: no database access, so every rule built on these is testable.
 *
 * PRIVACY: lead and request rows carry golfer names, emails and phones. They
 * are read server-side only (lib/crm/load.ts) and must never be passed to a
 * client component.
 */

export const STAGES = [
  { value: "new", label: "New" },
  { value: "intro_sent", label: "Intro sent" },
  { value: "fitting_booked", label: "Fitting booked" },
  { value: "closed", label: "Closed" },
] as const
export type Stage = (typeof STAGES)[number]["value"]

/** Why a golfer request was closed. "Cold" is a reason, not a stage. */
export const CLOSED_REASONS = [
  { value: "completed", label: "Completed" },
  { value: "cold", label: "Went cold" },
  { value: "rerouted", label: "Rerouted" },
  { value: "spam_or_test", label: "Spam or test" },
  { value: "other", label: "Other" },
] as const

/** Pitch statuses, as constrained on cfd_shop_verification.status. */
export const PITCH_STATUSES = [
  { value: "unknown", label: "Not pitched" },
  { value: "pitched", label: "Pitched" },
  { value: "verified", label: "Verified" },
  { value: "declined", label: "Declined" },
  { value: "inactive", label: "Inactive" },
] as const

export const INQUIRY_STATUSES = [
  { value: "open", label: "Open" },
  { value: "waiting", label: "Waiting" },
  { value: "resolved", label: "Resolved" },
  { value: "declined", label: "Declined" },
] as const

export const VERIFICATION_STATUSES = [
  { value: "claim_pending", label: "Claim pending" },
  { value: "verified", label: "Verified (claimed)" },
  { value: "unclaimed", label: "Unclaimed" },
  { value: "declined", label: "Declined" },
  { value: "inactive", label: "Inactive" },
] as const
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number]["value"]

type Option = { value: string; label: string }
export const isOneOf = (options: readonly Option[], value: string): boolean =>
  options.some((o) => o.value === value)
export const labelOf = (options: readonly Option[], value: string): string =>
  options.find((o) => o.value === value)?.label ?? value.replace(/_/g, " ")

export interface LeadRow {
  id: string
  ref: string | null
  received_at: string
  golfer_name: string
  golfer_email: string | null
  golfer_phone: string | null
  golfer_location: string | null
  request_summary: string | null
  shop_id: string | null
  shop_name: string | null
  rerouted_from_shop_id: string | null
  rerouted_from_shop_name: string | null
  status: string
  last_activity_on: string | null
  source: string
  notes: string | null
  fitting_request_id: string | null
  closed_reason: string | null
  hidden_at: string | null
  /** How many Gmail threads exist. The thread ids never leave the loader. */
  thread_count: number
}

export interface RequestRow {
  id: string
  shop_id: string | null
  shop_name: string | null
  visitor_name: string
  visitor_email: string
  visitor_phone: string | null
  fitting_type: string | null
  preferred_date: string | null
  preferred_time: string | null
  notes: string | null
  status: string
  created_at: string
  notified_at: string | null
  shop_sent_at: string | null
  owner_forwarded_at: string | null
  outcome: string | null
  outcome_at: string | null
  crm_hidden_at: string | null
}

export interface ShopRecord {
  id: string
  slug: string
  name: string
  city: string | null
  state_code: string | null
  status: string
  claimed_at: string | null
  owner_email: string | null
  contact_email: string | null
  free_request_used_at: string | null
  is_featured: boolean | null
  listing_tier: string | null
  verified_at: string | null
  verified_expires_at: string | null
  verified_plan: string | null
  featured_payer_email: string | null
  featured_payer_at: string | null
  created_at: string
}

export interface ClaimRow {
  id: string
  shop_id: string
  claimant_name: string
  claimant_role: string | null
  claimant_email: string
  review_status: string
  created_at: string
}

export interface SubmissionRow {
  id: string
  name: string
  city: string
  state_code: string
  review_status: string
  published_shop_id: string | null
  published_at: string | null
  created_at: string
}

export interface UpdateRow {
  id: string
  shop_id: string
  requester_name: string
  review_status: string
  created_at: string
}

export interface OwnerEditRow {
  id: string
  shop_id: string
  kind: string
  review_status: string
  reviewed_at: string | null
  created_at: string
}

export interface InquiryRow {
  id: string
  shop_id: string | null
  shop_name: string
  contact_name: string | null
  kind: string
  summary: string | null
  status: string
  received_at: string | null
  last_activity_on: string | null
  notes: string | null
  created_at: string
}

export interface VerificationRow {
  id: string
  shop_id: string | null
  shop_name: string
  status: string
  do_not_pitch: boolean
  pitched_at: string | null
  verified_at: string | null
  declined_at: string | null
  notes: string | null
}

export interface PaymentRow {
  id: string
  shop_id: string
  amount_total: number | null
  paid_at: string
}

export interface EventRow {
  id: string
  occurred_at: string
  entity_type: string
  entity_id: string | null
  cfd_lead_id: string | null
  fitting_request_id: string | null
  shop_id: string | null
  event_type: string
  from_value: string | null
  to_value: string | null
  summary: string | null
  actor: string
}

export interface NoteRow {
  id: string
  shop_id: string | null
  cfd_lead_id: string | null
  fitting_request_id: string | null
  inquiry_id: string | null
  body: string
  author: string
  supersedes: string | null
  created_at: string
}

/** Everything the CRM views are built from. */
export interface CrmData {
  leads: LeadRow[]
  requests: RequestRow[]
  shops: Map<string, ShopRecord>
  claims: ClaimRow[]
  submissions: SubmissionRow[]
  updates: UpdateRow[]
  ownerEdits: OwnerEditRow[]
  inquiries: InquiryRow[]
  verifications: VerificationRow[]
  payments: PaymentRow[]
  events: EventRow[]
  notes: NoteRow[]
}
