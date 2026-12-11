import { beforeEach, describe, expect, it, vi } from "vitest"
import { memDb, resetMemDb } from "@/lib/test/memory-supabase"

vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: (await import("@/lib/test/memory-supabase")).memClient,
}))
vi.mock("@/lib/supabase/queries/shared", () => ({
  escapeLikePattern: (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`),
}))
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ webhooks: { constructEventAsync: async (body: string) => JSON.parse(body) } }),
}))
vi.mock("@/lib/verified", async () => {
  const { memDb: db } = await import("@/lib/test/memory-supabase")
  return {
    activateFeaturedShop: vi.fn(async (slug: string) => {
      for (const s of db.shops) if (s.slug === slug) Object.assign(s, { listing_tier: "featured", verified_expires_at: "2099-01-01T00:00:00Z" })
      return slug
    }),
    lapseFeaturedShop: vi.fn(),
  }
})
const mail = vi.hoisted(() => ({
  sendPaymentReceivedEmail: vi.fn(async (_: unknown) => true),
  notifyNewFittingRequest: vi.fn(async (_: Record<string, unknown>) => true),
  sendHeldReleasedNotice: vi.fn(async (_: Record<string, unknown>) => true),
  sendShopRequest: vi.fn(async () => true),
  sendGolferConfirmation: vi.fn(async () => true),
  sendLeadReminders: vi.fn(async () => true),
}))
vi.mock("@/lib/email", () => mail)

import { POST } from "@/app/api/stripe/webhook/route"
import { releaseHeldForPaidShops } from "@/lib/leads/held"

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test"

const shop = { id: "s1", name: "Tee Time", slug: "tee-time", status: "active", claimed_at: "2026-11-01T00:00:00Z", owner_email: "owner@shop.test", listing_tier: "free", verified_expires_at: null }
const lead = (id: string, o: Record<string, unknown> = {}) => ({
  id, shop_id: "s1", status: "held_payment", outcome: null, visitor_name: "Jo", visitor_email: "jo@golfer.test",
  visitor_phone: null, fitting_type: "irons", preferred_date: null, preferred_time: null, notes: null,
  notified_at: "2026-12-01T00:00:00Z", shop_sent_at: null, owner_forwarded_at: null, released_at: null,
  shops: shop, ...o,
})
const PAYER = "payer@payer.test"
const paidEvent = (session = "cs_test_1", payer = "owner@shop.test") => new Request("http://x/api/stripe/webhook", {
  method: "POST",
  headers: { "stripe-signature": "sig" },
  body: JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { id: session, payment_status: "paid", metadata: { shop_id: "s1", shop_slug: "tee-time", plan: "monthly" }, amount_total: 4900, customer_details: { email: payer } } },
  }),
})
const rows = () => memDb.fitting_requests

beforeEach(() => {
  resetMemDb({
    shops: [{ ...shop }],
    shop_payments: [],
    fitting_requests: [lead("h1"), lead("h2"), lead("other", { shop_id: "s2", shops: { ...shop, id: "s2" } }), lead("done", { status: "contacted", owner_forwarded_at: "2026-11-02T00:00:00Z" })],
  })
  vi.clearAllMocks()
})

describe("Stripe webhook releases held requests", () => {
  it("delivers the shop's held requests to the owner and tells the admin", async () => {
    expect((await POST(paidEvent())).status).toBe(200)
    const [h1, h2, other, done] = rows()
    for (const r of [h1, h2]) {
      expect(r.status).toBe("contacted")
      expect(r.owner_forwarded_at).toBeTruthy()
      expect(r.released_at).toBeTruthy()
    }
    expect(other.status).toBe("held_payment") // another shop's request stays held
    expect(done.owner_forwarded_at).toBe("2026-11-02T00:00:00Z")
    const owner = mail.notifyNewFittingRequest.mock.calls.map((c) => c[0])
    expect(owner).toHaveLength(2)
    expect(owner.every((c) => c.ownerEmail === "owner@shop.test" && !c.held)).toBe(true)
    expect(mail.sendHeldReleasedNotice).toHaveBeenCalledWith({ shopName: "Tee Time", released: 2, forwarded: 2 })
  })

  it("is idempotent across webhook retries", async () => {
    await POST(paidEvent())
    await POST(paidEvent()) // same event delivered again
    await POST(paidEvent())
    expect(mail.notifyNewFittingRequest).toHaveBeenCalledTimes(2)
    expect(mail.sendHeldReleasedNotice).toHaveBeenCalledTimes(1)
    expect(memDb.shop_payments).toHaveLength(1)
  })

  it("a retry finishes a release whose owner send failed the first time", async () => {
    mail.notifyNewFittingRequest.mockResolvedValueOnce(false)
    await POST(paidEvent())
    expect(rows().filter((r) => r.shop_id === "s1" && r.owner_forwarded_at === null).length).toBeGreaterThan(0)
    await POST(paidEvent()) // Stripe retry → duplicate gate → release runs again
    expect(rows().filter((r) => ["h1", "h2"].includes(String(r.id))).every((r) => r.owner_forwarded_at)).toBe(true)
    expect(mail.sendHeldReleasedNotice).toHaveBeenCalledTimes(1)
  })

  it("ignores unpaid sessions (nothing released)", async () => {
    const req = new Request("http://x", { method: "POST", headers: { "stripe-signature": "s" }, body: JSON.stringify({
      type: "checkout.session.completed", data: { object: { id: "cs_2", payment_status: "unpaid", metadata: { shop_id: "s1", shop_slug: "tee-time" } } },
    }) })
    await POST(req)
    expect(rows()[0].status).toBe("held_payment")
  })

  it("daily backstop releases held requests for shops that are paid", async () => {
    for (const r of rows()) if (r.shop_id === "s1") (r.shops as Record<string, unknown>) = { ...shop, listing_tier: "featured", verified_expires_at: "2099-01-01T00:00:00Z" }
    expect(await releaseHeldForPaidShops()).toBe(2)
    expect(await releaseHeldForPaidShops()).toBe(0)
    expect(rows()[2].status).toBe("held_payment") // s2 isn't paid
  })
})

describe("unclaimed shop paid through the one-click pay link", () => {
  const unclaimed = (o: Record<string, unknown> = {}) => {
    const u = { ...shop, claimed_at: null, owner_email: null, contact_email: null, ...o }
    memDb.shops[0] = { ...u }
    for (const r of rows()) if (r.shop_id === "s1") r.shops = u
    return u
  }
  const detailsSentTo = () =>
    mail.notifyNewFittingRequest.mock.calls.map((c) => c[0]).filter((c) => !c.held)

  it("activates the right shop and releases its held requests; payer is not made owner", async () => {
    unclaimed({ contact_email: "info@shop.test" })
    expect((await POST(paidEvent("cs_u1", PAYER))).status).toBe(200)
    const s1 = memDb.shops[0]
    expect(s1.listing_tier).toBe("featured")
    expect(s1.claimed_at).toBeNull() // paying does not claim the listing
    expect(s1.owner_email).toBeNull() // ...or grant owner access
    expect(rows().filter((r) => r.shop_id === "s1" && r.released_at).map((r) => r.status)).toEqual(["contacted", "contacted"])
    expect(rows()[2].status).toBe("held_payment") // other shop untouched
  })

  it("records the payer's email and time on the shop", async () => {
    unclaimed()
    await POST(paidEvent("cs_u2", PAYER.toUpperCase()))
    expect(memDb.shops[0].featured_payer_email).toBe(PAYER)
    expect(memDb.shops[0].featured_payer_at).toBeTruthy()
  })

  it("golfer details go to contact_email, never the payer's checkout email", async () => {
    unclaimed({ contact_email: "info@shop.test" })
    await POST(paidEvent("cs_u3", PAYER))
    const sent = detailsSentTo()
    expect(sent).toHaveLength(2)
    for (const c of sent) {
      expect(c.ownerEmail).toBe("info@shop.test")
      expect(c.visitorEmail).toBe("jo@golfer.test")
    }
    expect(JSON.stringify([...mail.notifyNewFittingRequest.mock.calls, ...mail.sendHeldReleasedNotice.mock.calls])).not.toContain(PAYER)
  })

  it("owner_email beats contact_email; with neither, details go to the admin to forward", async () => {
    unclaimed({ owner_email: "owner@shop.test", contact_email: "info@shop.test" })
    await POST(paidEvent("cs_u4", PAYER))
    expect(detailsSentTo().every((c) => c.ownerEmail === "owner@shop.test")).toBe(true)

    resetMemDb({ shops: [{ ...shop }], shop_payments: [], fitting_requests: [lead("h9")] })
    vi.clearAllMocks()
    unclaimed()
    await POST(paidEvent("cs_u5", PAYER))
    const [only] = detailsSentTo()
    expect(only.ownerEmail).toBeNull()
    expect(only.released).toEqual({ via: "admin" })
    expect(JSON.stringify(mail.notifyNewFittingRequest.mock.calls)).not.toContain(PAYER)
    expect(memDb.fitting_requests[0].owner_forwarded_at).toBeTruthy() // delivered once
  })

  it("retries don't resend or re-record", async () => {
    unclaimed({ contact_email: "info@shop.test" })
    await POST(paidEvent("cs_u6", PAYER))
    await POST(paidEvent("cs_u6", PAYER))
    expect(detailsSentTo()).toHaveLength(2)
    expect(mail.sendHeldReleasedNotice).toHaveBeenCalledTimes(1)
  })
})
