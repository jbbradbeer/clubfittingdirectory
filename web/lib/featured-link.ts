import crypto from "node:crypto"
import { SITE_URL } from "@/lib/constants"

/**
 * Tamper-resistant one-click Featured pay link for a shop (held-request
 * upgrade email). Format: /onboard/featured/<shopId>.<hmac>
 *
 * The HMAC (SHA-256, server secret, purpose-prefixed) covers the shop id, so
 * editing the id in the URL, or guessing a link for another shop, fails. The
 * link only identifies WHICH shop to pay for. It grants nothing: no claim, no
 * owner access, no golfer details. Checkout is created server-side from the
 * verified id (app/api/checkout/link), so the browser never supplies a shop.
 *
 * Secret: FEATURED_LINK_SECRET, else PORTAL_SECRET. With neither set, links
 * can't be made or verified (fail closed).
 */

const PURPOSE = "cfd-featured-link.v1"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function secret(): string | null {
  return process.env.FEATURED_LINK_SECRET || process.env.PORTAL_SECRET || null
}

function sign(shopId: string, sec: string): string {
  return crypto.createHmac("sha256", sec).update(`${PURPOSE}\n${shopId.toLowerCase()}`).digest("hex")
}

export function signFeaturedToken(shopId: string): string | null {
  const sec = secret()
  if (!sec || !UUID_RE.test(shopId)) return null
  return `${shopId.toLowerCase()}.${sign(shopId, sec)}`
}

/** The shop id inside a valid token, or null for anything forged/malformed. */
export function verifyFeaturedToken(token: unknown): string | null {
  const sec = secret()
  if (!sec || typeof token !== "string" || token.length > 120) return null
  const dot = token.indexOf(".")
  if (dot < 0) return null
  const shopId = token.slice(0, dot).toLowerCase()
  const sig = token.slice(dot + 1)
  if (!UUID_RE.test(shopId) || !/^[0-9a-f]{64}$/.test(sig)) return null
  const want = Buffer.from(sign(shopId, sec))
  const got = Buffer.from(sig)
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? shopId : null
}

/** Absolute pay-link URL, or null when no secret is configured. */
export function featuredPayUrl(shopId: string, siteUrl: string = SITE_URL): string | null {
  const token = signFeaturedToken(shopId)
  return token ? `${siteUrl}/onboard/featured/${token}` : null
}

/* Same early-renew rules as /api/checkout, so a link can't double-charge a
   shop that's already Featured with plenty of runway. */
const EARLY_RENEW_WINDOW_DAYS = 60

export function alreadyFeaturedMessage(
  shop: { listing_tier: string | null; verified_expires_at: string | null; verified_plan: string | null },
  now: Date = new Date(),
): string | null {
  if (shop.listing_tier !== "featured" || !shop.verified_expires_at) return null
  const daysLeft = (new Date(shop.verified_expires_at).getTime() - now.getTime()) / 86_400_000
  if (shop.verified_plan === "monthly" && daysLeft > 0) {
    return "This shop is already Featured on the monthly plan — it renews automatically."
  }
  if (shop.verified_plan !== "monthly" && daysLeft > EARLY_RENEW_WINDOW_DAYS) {
    return "This shop is already Featured. Renewal opens 60 days before expiry."
  }
  return null
}
