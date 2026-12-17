import { latest } from "@/lib/crm/dates"
import type { GolferRow } from "@/lib/crm/leads"
import { searchMatcher } from "@/lib/crm/search"
import type { TimelineItem } from "@/lib/crm/timeline"
import type {
  ClaimRow, CrmData, InquiryRow, NoteRow, ShopRecord, SubmissionRow, VerificationRow, VerificationStatus,
} from "@/lib/crm/types"

/** Every shop that has interacted with us, with its derived status and counts. */

export interface CrmShopRow {
  shop: ShopRecord
  status: VerificationStatus
  pitch: VerificationRow | null
  doNotPitch: boolean
  latestClaim: ClaimRow | null
  claimPending: boolean
  /** Set when the listing came from a "submit a shop" form. */
  submittedAt: string | null
  leadsReceived: number
  openLeads: number
  featured: boolean
  ownerEmail: string | null
  openUpdates: number
  notesCount: number
  lastActivity: string | null
}

export const shopHref = (id: string) => `/admin/tracker/shops/${id}`
export const unlinkedHref = (kind: "inquiry" | "verification", id: string) =>
  `/admin/tracker/shops/unlinked/${kind}/${id}`

/**
 * Where a shop stands, first match wins: inactive, declined, verified
 * (claimed), claim pending, unclaimed. `shops.verified` is a leftover Google
 * flag and plays no part; it isn't even loaded.
 */
export function verificationStatus(
  shop: Pick<ShopRecord, "status" | "claimed_at">,
  pitch: Pick<VerificationRow, "status" | "do_not_pitch"> | null,
  inquiries: Pick<InquiryRow, "status">[],
  claims: Pick<ClaimRow, "review_status">[],
): VerificationStatus {
  if (shop.status !== "active" || pitch?.status === "inactive") return "inactive"
  if (pitch?.status === "declined") return "declined"
  if (pitch?.do_not_pitch && inquiries.some((i) => i.status === "declined")) return "declined"
  if (shop.claimed_at) return "verified"
  if (claims.some((c) => c.review_status === "new")) return "claim_pending"
  return "unclaimed"
}

export const isFeatured = (s: Pick<ShopRecord, "is_featured" | "listing_tier">) =>
  Boolean(s.is_featured) || s.listing_tier === "featured"

/** Golfer requests that involve a shop: matched to it, or rerouted away from it. */
export const golfersForShop = (golfers: GolferRow[], shopId: string) =>
  golfers.filter((g) => !g.hidden && (g.shopId === shopId || g.reroutedFromId === shopId))

/** Notes still in force (an edited note is replaced by a newer row). */
export function currentNotes(notes: NoteRow[]): NoteRow[] {
  const replaced = new Set(notes.map((n) => n.supersedes))
  return notes
    .filter((n) => !replaced.has(n.id))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}

/** A shop's notes, including those written on an inquiry before it was linked. */
export function notesForShop(data: Pick<CrmData, "notes" | "inquiries">, shopId: string): NoteRow[] {
  const inquiryIds = new Set(data.inquiries.filter((i) => i.shop_id === shopId).map((i) => i.id))
  return currentNotes(data.notes).filter(
    (n) => n.shop_id === shopId || (n.inquiry_id !== null && inquiryIds.has(n.inquiry_id)),
  )
}

/** Owner address, then the shop's public contact, then whoever last claimed it. */
export function ownerEmail(shop: ShopRecord, claims: ClaimRow[]): string | null {
  return shop.owner_email || shop.contact_email || newestClaim(claims)?.claimant_email || null
}

const newestClaim = (claims: ClaimRow[]): ClaimRow | null =>
  [...claims].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null

export function buildShopRow(
  shop: ShopRecord, data: CrmData, golfers: GolferRow[], timeline: TimelineItem[],
): CrmShopRow {
  const claims = data.claims.filter((c) => c.shop_id === shop.id)
  const inquiries = data.inquiries.filter((i) => i.shop_id === shop.id)
  const pitch = data.verifications.find((v) => v.shop_id === shop.id) ?? null
  const related = golfersForShop(golfers, shop.id)
  const notes = notesForShop(data, shop.id)
  return {
    shop,
    status: verificationStatus(shop, pitch, inquiries, claims),
    pitch,
    doNotPitch: Boolean(pitch?.do_not_pitch),
    latestClaim: newestClaim(claims),
    claimPending: claims.some((c) => c.review_status === "new"),
    submittedAt: data.submissions.find((s) => s.published_shop_id === shop.id)?.created_at ?? null,
    leadsReceived: related.length,
    openLeads: related.filter((g) => g.open && g.shopId === shop.id).length,
    featured: isFeatured(shop),
    ownerEmail: ownerEmail(shop, claims),
    openUpdates: data.updates.filter((u) => u.shop_id === shop.id && u.review_status === "new").length,
    notesCount: notes.length,
    lastActivity: latest([
      ...timeline.filter((i) => !i.test && i.shopIds.includes(shop.id)).map((i) => i.at),
      ...related.map((g) => g.lastActivity),
      ...notes.map((n) => n.created_at),
      ...inquiries.map((i) => i.last_activity_on),
    ]),
  }
}

/** Ids of every shop that belongs in the CRM. */
export function crmShopIds(data: CrmData, golfers: GolferRow[]): Set<string> {
  const ids: (string | null)[] = [
    ...data.claims.map((c) => c.shop_id),
    ...data.submissions.map((s) => s.published_shop_id),
    ...data.updates.map((u) => u.shop_id),
    ...data.ownerEdits.map((o) => o.shop_id),
    ...data.inquiries.map((i) => i.shop_id),
    ...data.verifications.map((v) => v.shop_id),
    ...data.notes.map((n) => n.shop_id),
    ...golfers.filter((g) => !g.hidden).flatMap((g) => [g.shopId, g.reroutedFromId]),
    ...[...data.shops.values()]
      .filter((s) => s.claimed_at || s.free_request_used_at || s.featured_payer_at || isFeatured(s))
      .map((s) => s.id),
  ]
  return new Set(ids.filter((id): id is string => id !== null && data.shops.has(id)))
}

export function buildShopRows(data: CrmData, golfers: GolferRow[], timeline: TimelineItem[]): CrmShopRow[] {
  return [...crmShopIds(data, golfers)].map((id) => buildShopRow(data.shops.get(id)!, data, golfers, timeline))
}

/* ── Rows with no listing behind them ── */

export interface UnlinkedRow {
  kind: "inquiry" | "verification"
  id: string
  shopName: string
  status: string
  date: string | null
}

export function unlinkedRows(data: Pick<CrmData, "inquiries" | "verifications">): UnlinkedRow[] {
  return [
    ...data.inquiries.filter((i) => !i.shop_id).map((i) => ({
      kind: "inquiry" as const, id: i.id, shopName: i.shop_name, status: i.status, date: i.received_at,
    })),
    ...data.verifications.filter((v) => !v.shop_id).map((v) => ({
      kind: "verification" as const, id: v.id, shopName: v.shop_name, status: v.status,
      date: v.verified_at ?? v.declined_at ?? v.pitched_at,
    })),
  ].sort((a, b) => a.shopName.localeCompare(b.shopName) || a.kind.localeCompare(b.kind))
}

/** Submissions with no listing yet: waiting for review, or approved but never linked. */
export const unlistedSubmissions = (submissions: SubmissionRow[]) =>
  submissions
    .filter((s) => s.review_status === "new" || (s.review_status === "approved" && !s.published_shop_id))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))

/* ── Filters, search, sort ── */

export interface ShopFilters {
  q?: string
  statuses?: string[]
  listing?: string
  state?: string
  pitched?: boolean
  leads?: boolean
  freeUsed?: boolean
  featured?: boolean
  updates?: boolean
  claimPending?: boolean
}

export function filterShops(
  rows: CrmShopRow[], f: ShopFilters,
): { rows: CrmShopRow[]; statusCounts: Record<VerificationStatus, number> } {
  const matches = searchMatcher(f.q)
  const base = rows.filter((r) => {
    if (f.listing === "active" && r.shop.status !== "active") return false
    if (f.listing === "inactive" && r.shop.status === "active") return false
    if (f.state && r.shop.state_code !== f.state) return false
    if (f.pitched && !awaitingClaim(r)) return false
    if (f.leads && r.leadsReceived === 0) return false
    if (f.freeUsed && !r.shop.free_request_used_at) return false
    if (f.featured && !r.featured) return false
    if (f.updates && r.openUpdates === 0) return false
    if (f.claimPending && !r.claimPending) return false
    return !matches || matches([r.shop.name, r.shop.city, r.ownerEmail])
  })
  const statusCounts: Record<VerificationStatus, number> =
    { claim_pending: 0, verified: 0, unclaimed: 0, declined: 0, inactive: 0 }
  for (const r of base) statusCounts[r.status] += 1
  const picked = f.statuses?.length ? base.filter((r) => f.statuses!.includes(r.status)) : base
  return {
    rows: [...picked].sort(
      (a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "") || a.shop.name.localeCompare(b.shop.name),
    ),
    statusCounts,
  }
}

/** Pitched, and still neither claimed nor declined. */
export const awaitingClaim = (r: Pick<CrmShopRow, "status" | "pitch">) =>
  r.status === "unclaimed" && r.pitch?.status === "pitched"

/** The new shop's contact for cfd_leads.shop_contact after a reroute.
    The stored values are free-text contact notes, so this is the shop's email:
    owner email first, then the listing's contact email, otherwise null. */
export function shopContactFor(shop: { owner_email?: string | null; contact_email?: string | null }): string | null {
  return shop.owner_email?.trim() || shop.contact_email?.trim() || null
}
