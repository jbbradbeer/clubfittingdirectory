import { createAdminClient } from "@/lib/supabase/admin"
import { sendHeldReleasedNotice } from "@/lib/email"
import { forwardLeadToOwner } from "@/lib/leads/relay"
import { isPaidFeatured } from "@/lib/leads/allowance"
import { log } from "@/lib/logger"

/**
 * Releasing requests held because the shop had used its free one.
 *
 * Called after a successful Featured payment (Stripe webhook, admin "Activate
 * Featured") and daily as a backstop. Idempotent:
 *   1. held → 'new' is one conditional UPDATE (status = 'held_payment'), so a
 *      webhook retry or a parallel run can't release a row twice;
 *   2. the owner send is forwardLeadToOwner, which claims owner_forwarded_at
 *      first, so the golfer's details go out once;
 *   3. released-but-unsent rows (owner send failed, or no verified owner yet)
 *      are picked up again on the next call;
 *   4. the founder notice only goes out for rows THIS call released.
 */

export type ReleaseResult = { released: number; forwarded: number }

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
    .select("id")
    .eq("shop_id", shopId)
    .not("released_at", "is", null)
    .is("owner_forwarded_at", null)
    .is("outcome", null)
    .eq("status", "new")
  if (pendErr) throw pendErr

  let forwarded = 0
  for (const row of pending ?? []) {
    const { error: failed } = await forwardLeadToOwner(row.id)
    if (failed) log.warn("leads/held", "released request not sent to owner yet", { id: row.id, reason: failed })
    else forwarded++
  }

  if (released > 0) {
    const { data: shop } = await supabase.from("shops").select("name").eq("id", shopId).single()
    await sendHeldReleasedNotice({ shopName: shop?.name ?? "a shop", released, forwarded })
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

/** Daily backstop: release for every shop that is paid but still has held rows. */
export async function releaseHeldForPaidShops(now: Date = new Date()): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("fitting_requests")
    .select("shop_id, shops!inner(listing_tier, verified_expires_at)")
    .eq("status", "held_payment")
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
