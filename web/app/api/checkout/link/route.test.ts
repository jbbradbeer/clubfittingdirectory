import { beforeEach, describe, expect, it, vi } from "vitest"
import { memDb, resetMemDb } from "@/lib/test/memory-supabase"

vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: (await import("@/lib/test/memory-supabase")).memClient,
}))
vi.mock("@/lib/rate-limit", () => ({ rateLimitOk: () => true, clientIp: () => "1.2.3.4" }))
const stripe = vi.hoisted(() => ({ create: vi.fn(async (_: Record<string, unknown>) => ({ id: "cs_1", url: "https://stripe.test/pay" })) }))
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ checkout: { sessions: { create: stripe.create } } }),
  getVerifiedPrice: async () => ({ id: "price_1", recurring: { interval: "month" } }),
}))

import { POST } from "@/app/api/checkout/link/route"
import { signFeaturedToken } from "@/lib/featured-link"

const A = "10c1b371-1d26-4ee0-8c06-935e768d8d99"
const B = "24752313-dcd6-4d9e-bf60-be910e7a13ab"
const shop = (id: string, o: Record<string, unknown> = {}) => ({
  id, slug: `shop-${id.slice(0, 4)}`, status: "active", claimed_at: null, owner_email: null,
  listing_tier: "free", verified_expires_at: null, verified_plan: null, ...o,
})
const post = (body: unknown) =>
  POST(new Request("http://x/api/checkout/link", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }))

beforeEach(() => {
  vi.stubEnv("PORTAL_SECRET", "test-secret-one")
  resetMemDb({ shops: [shop(A), shop(B)] })
  stripe.create.mockClear()
})

describe("POST /api/checkout/link", () => {
  it("creates a checkout bound to the token's shop, for an UNCLAIMED shop, with no email prefill", async () => {
    const res = await post({ token: signFeaturedToken(A), plan: "monthly" })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: "https://stripe.test/pay" })
    const args = stripe.create.mock.calls[0][0] as Record<string, unknown>
    expect(args.client_reference_id).toBe(A)
    expect(args.metadata).toMatchObject({ shop_id: A, shop_slug: `shop-${A.slice(0, 4)}`, plan: "monthly" })
    expect(args.subscription_data).toMatchObject({ metadata: { shop_id: A } })
    expect(args).not.toHaveProperty("customer_email")
    expect(memDb.shops[0].claimed_at).toBeNull() // nothing claimed
  })

  it("rejects a tampered link: another shop's id with this signature", async () => {
    const sigA = signFeaturedToken(A)!.split(".")[1]
    const res = await post({ token: `${B}.${sigA}`, plan: "annual" })
    expect(res.status).toBe(400)
    expect(stripe.create).not.toHaveBeenCalled()
  })

  it("rejects missing, junk, and slug-only requests (the browser can't name a shop)", async () => {
    for (const body of [{}, { token: "x" }, { shop_slug: "shop-1", plan: "annual" }, { token: `${A}.${"a".repeat(64)}` }]) {
      expect((await post(body)).status).toBe(400)
    }
    expect(stripe.create).not.toHaveBeenCalled()
  })

  it("won't double-charge a shop that's already Featured with runway", async () => {
    memDb.shops[0] = shop(A, { listing_tier: "featured", verified_plan: "monthly", verified_expires_at: "2099-01-01T00:00:00Z" })
    expect((await post({ token: signFeaturedToken(A), plan: "annual" })).status).toBe(400)
    expect(stripe.create).not.toHaveBeenCalled()
  })

  it("rejects a valid link for an inactive shop", async () => {
    memDb.shops[0] = shop(A, { status: "inactive" })
    expect((await post({ token: signFeaturedToken(A) })).status).toBe(400)
  })
})
