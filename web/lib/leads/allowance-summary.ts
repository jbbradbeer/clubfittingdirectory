import { isPaidFeatured } from "@/lib/leads/allowance"

/** One row per shop for the admin allowance table. Pure, so it's testable. */
export type AllowanceRow = {
  shopId: string
  name: string
  slug: string
  freeUsed: boolean
  paid: boolean
  held: number
  payerEmail: string | null
  payerAt: string | null
}

type ShopIn = {
  id: string; name: string; slug: string
  listing_tier: string | null; verified_expires_at: string | null
  free_request_used_at: string | null
  featured_payer_email?: string | null
  featured_payer_at?: string | null
}

export function summarizeAllowance(shops: ShopIn[], heldShopIds: (string | null)[], now: Date = new Date()): AllowanceRow[] {
  const held = new Map<string, number>()
  for (const id of heldShopIds) if (id) held.set(id, (held.get(id) ?? 0) + 1)
  return shops
    .map((s) => ({
      shopId: s.id,
      name: s.name,
      slug: s.slug,
      freeUsed: Boolean(s.free_request_used_at),
      paid: isPaidFeatured(s, now),
      held: held.get(s.id) ?? 0,
      payerEmail: s.featured_payer_email ?? null,
      payerAt: s.featured_payer_at ?? null,
    }))
    .sort((a, b) => b.held - a.held || a.name.localeCompare(b.name))
}
