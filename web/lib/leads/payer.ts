import { createAdminClient } from "@/lib/supabase/admin"
import { log } from "@/lib/logger"

/**
 * Remember who paid for a shop's Featured plan (migration 030), for the
 * founder to review in the admin allowance table. Paying does NOT claim the
 * listing or make the payer an owner, and this address is never used to
 * deliver golfer details (lib/leads/held.ts sends only to owner_email,
 * contact_email, or the admin). Best-effort: never fails the webhook, and a
 * missing column (030 not applied yet) just logs.
 */
export async function recordFeaturedPayer(
  shopId: string, email: string | null | undefined, now: Date = new Date(),
): Promise<void> {
  const clean = email?.trim().toLowerCase()
  if (!clean) return
  try {
    const { error } = await createAdminClient()
      .from("shops")
      .update({ featured_payer_email: clean, featured_payer_at: now.toISOString() })
      .eq("id", shopId)
    if (error) throw error
  } catch (e) {
    log.warn("leads/payer", "could not record Featured payer", { shopId, error: e })
  }
}
