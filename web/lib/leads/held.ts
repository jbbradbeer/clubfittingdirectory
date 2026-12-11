import { createAdminClient } from "@/lib/supabase/admin"
import { notifyNewFittingRequest, sendHeldReleasedNotice } from "@/lib/email"
import { heldEmailRecipient, isPaidFeatured } from "@/lib/leads/allowance"
import { NOTIFY_ADMIN_TO } from "@/lib/email-guard"
import { log } from "@/lib/logger"

/**
 * Releasing requests held because the shop had used its free one.
 *
 * Called after a successful Featured payment (Stripe webhook, admin "Activate
 * Featured") and daily as a backstop. Idempotent:
 *   1. held → 'new' is one conditional UPDATE (status = 'held_payment'), so a
 *      webhook retry or a parallel run can't release a row twice;
 *   2. the send claims owner_forwarded_at first (conditional update), so the
 *      golfer's details go out once;
 *   3. released-but-unsent rows (owner send failed, or no verified owner yet)
 *      are picked up again on the next call;
 *   4. the founder notice only goes out for rows THIS call released.
 */

export type ReleaseResult = { released: number; forwarded: number }

type ReleasedLead = {
  id: string; visitor_name: string; visitor_email: string; visitor_phone: string | null
  fitting_type: string | null; preferred_date: string | null; preferred_time: string | null
  notes: string | null; notified_at: string | null
}

/**
 * Send one released request's full details to the shop: owner_email, then
 * contact_email, else the admin to forward. NEVER the payer's checkout email.
 * Works for unclaimed shops too (a payment doesn't claim the listing).
 */
async function deliverReleased(
  lead: ReleasedLead,
  shop: { name: string; slug: string; owner_email: string | null; contact_email: string | null },
  now: Date,
): Promise<boolean> {
  const supabase = createAdminClient()
  const { data: won, error } = await supabase
    .from("fitting_requests")
    .update({
      owner_forwarded_at: now.toISOString(),
      status: "contacted",
      // Stops the un-notified retry from sending a second copy.
      notified_at: lead.notified_at ?? now.toISOString(),
    })
    .eq("id", lead.id)
    .is("owner_forwarded_at", null)
    .select("id")
  if (error) throw error
  if (!won?.length) return false // someone else already delivered it

  const to = heldEmailRecipient(shop, NOTIFY_ADMIN_TO)
  const sent = await notifyNewFittingRequest({
    shopName: shop.name, shopSlug: shop.slug,
    ownerEmail: to.via === "admin" ? null : to.to,
    released: { via: to.via },
    visitorName: lead.visitor_name, visitorEmail: lead.visitor_email, visitorPhone: lead.visitor_phone ?? "",
    fittingType: lead.fitting_type ?? "", preferredDate: lead.preferred_date ?? "",
    preferredTime: lead.preferred_time ?? "", notes: lead.notes ?? "",
  })
  if (!sent) {
    await supabase
      .from("fitting_requests")
      .update({ owner_forwarded_at: null, status: "new", notified_at: lead.notified_at })
      .eq("id", lead.id)
    return false
  }
  return true
}

export async function releaseHeldRequests(shopId: string, now: Date = new Date()): Promise<ReleaseResult> {
  const supabase = createAdminClient()

  const { data: flipped, error } = await supabase
    .from("fitting_requests")
    .update({ status: "new", released_at: now.toISOString() })
    .eq("shop_id", shopId)
    .eq("status", "held_payment")
    .select("id")
  if (error) throw error
  const released = flipped?.length ?? 0

  // Everything released and still not with the owner, including earlier
  // releases whose send failed.
  const { data: pending, error: pendErr } = await supabase
    .from("fitting_requests")
    .select("id, visitor_name, visitor_email, visitor_phone, fitting_type, preferred_date, preferred_time, notes, notified_at")
    .eq("shop_id", shopId)
    .not("released_at", "is", null)
    .is("owner_forwarded_at", null)
    .is("outcome", null)
    .eq("status", "new")
  if (pendErr) throw pendErr

  const { data: shop, error: shopErr } = await supabase
    .from("shops").select("name, slug, owner_email, contact_email").eq("id", shopId).single()
  if (shopErr || !shop) throw shopErr ?? new Error("shop not found")

  let forwarded = 0
  for (const row of (pending ?? []) as ReleasedLead[]) {
    if (await deliverReleased(row, shop, now)) forwarded++
    else log.warn("leads/held", "released request not sent yet", { id: row.id })
  }

  if (released > 0) {
    await sendHeldReleasedNotice({ shopName: shop.name ?? "a shop", released, forwarded })
    log.info("leads/held", "held requests released", { shopId, released, forwarded })
  }
  return { released, forwarded }
}

/** Never throws: payment handling must not fail because of a release. */
export async function releaseHeldSafely(shopId: string | null | undefined): Promise<void> {
  if (!shopId) return
  try {
    await releaseHeldRequests(shopId)
  } catch (e) {
    log.error("leads/held", "releasing held requests failed — daily run will retry", { shopId, error: e })
  }
}

/** Same, for callers that only know the slug (admin "Activate Featured"). */
export async function releaseHeldForSlug(slug: string): Promise<void> {
  try {
    const { data, error } = await createAdminClient()
      .from("shops").select("id").eq("slug", slug).eq("status", "active").limit(1)
    if (error) throw error
    await releaseHeldSafely(data?.[0]?.id)
  } catch (e) {
    log.error("leads/held", "could not look up shop to release held requests", { slug, error: e })
  }
}

/** Daily backstop: for every paid shop with held (or released-but-undelivered) rows. */
export async function releaseHeldForPaidShops(now: Date = new Date()): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("fitting_requests")
    .select("shop_id, shops!inner(listing_tier, verified_expires_at)")
    // Still held, or released earlier but never delivered (send failed).
    .or("status.eq.held_payment,and(status.eq.new,released_at.not.is.null,owner_forwarded_at.is.null)")
    .eq("shops.listing_tier", "featured")
    .limit(200)
  if (error) throw error
  const ids = new Set<string>()
  for (const r of data ?? []) {
    const rel = r.shops as unknown
    const s = (Array.isArray(rel) ? rel[0] : rel) as { verified_expires_at: string | null } | null
    const paid = isPaidFeatured(
      { id: r.shop_id ?? "", listing_tier: "featured", verified_expires_at: s?.verified_expires_at ?? null },
      now,
    )
    if (r.shop_id && paid) ids.add(r.shop_id)
  }
  let released = 0
  for (const id of ids) released += (await releaseHeldRequests(id, now)).released
  return released
}
