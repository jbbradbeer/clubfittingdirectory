import { createAdminClient } from "@/lib/supabase/admin"
import { log } from "@/lib/logger"

/**
 * One free fitting request per shop (migration 029).
 *
 *   paid Featured            → normal delivery, allowance untouched
 *   free request unused      → normal delivery, allowance marked used
 *   otherwise                → saved as 'held_payment' until the shop pays
 *
 * "Paid" is the Stripe-backed Featured tier only (listing_tier 'featured' and
 * not expired). Claiming / the free Verified badge does not count.
 */

export type AllowanceShop = {
  id: string
  listing_tier: string | null
  verified_expires_at: string | null
}

export type Allowance =
  | { decision: "paid" }
  | { decision: "free"; stamp: string | null }
  | { decision: "held" }

export function isPaidFeatured(shop: AllowanceShop, now: Date = new Date()): boolean {
  if (shop.listing_tier !== "featured") return false
  // activateFeaturedShop always stamps an expiry; a legacy row without one is
  // still shown as Featured on the site, so treat it as paid.
  if (!shop.verified_expires_at) return true
  return new Date(shop.verified_expires_at).getTime() > now.getTime()
}

/**
 * Decide how a new request for this shop is handled. Race-safe: the free
 * request is taken with one conditional UPDATE (only if still NULL), so two
 * simultaneous submissions can't both be the free one.
 *
 * Fails open: if the allowance can't be read (e.g. migration 029 not applied
 * yet), the request is delivered as today and the error logged. A golfer
 * request is never lost or wrongly held because of a database hiccup.
 */
export async function takeAllowance(shop: AllowanceShop, now: Date = new Date()): Promise<Allowance> {
  if (isPaidFeatured(shop, now)) return { decision: "paid" }
  const stamp = now.toISOString()
  try {
    const { data, error } = await createAdminClient()
      .from("shops")
      .update({ free_request_used_at: stamp })
      .eq("id", shop.id)
      .is("free_request_used_at", null)
      .select("id")
    if (error) throw error
    return (data?.length ?? 0) > 0 ? { decision: "free", stamp } : { decision: "held" }
  } catch (e) {
    log.error("leads/allowance", "allowance check failed — delivering as normal", { shopId: shop.id, error: e })
    return { decision: "free", stamp: null }
  }
}

/**
 * Who gets the held-request upgrade email: the verified owner's address, then
 * the shop's public contact address, then the admin (to forward it).
 */
export function heldEmailRecipient(
  shop: { owner_email: string | null; contact_email: string | null },
  adminTo: string,
): { to: string; via: "owner" | "contact" | "admin" } {
  const owner = shop.owner_email?.trim()
  if (owner) return { to: owner, via: "owner" }
  const contact = shop.contact_email?.trim()
  if (contact) return { to: contact, via: "contact" }
  return { to: adminTo, via: "admin" }
}

/** Give the free request back when the request it was spent on didn't save. */
export async function returnAllowance(shopId: string, stamp: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("shops")
    .update({ free_request_used_at: null })
    .eq("id", shopId)
    .eq("free_request_used_at", stamp)
  if (error) log.error("leads/allowance", "could not return free request", { shopId, error })
}
