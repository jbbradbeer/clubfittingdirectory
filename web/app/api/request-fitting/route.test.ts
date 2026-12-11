import { beforeEach, describe, expect, it, vi } from "vitest"
import { memDb, resetMemDb } from "@/lib/test/memory-supabase"

vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: (await import("@/lib/test/memory-supabase")).memClient,
}))
vi.mock("@/lib/rate-limit", () => ({ rateLimitOk: () => true, clientIp: () => "1.2.3.4" }))
const mail = vi.hoisted(() => ({
  notifyNewFittingRequest: vi.fn(async (_: Record<string, unknown>) => true),
  sendHeldRequestPayLink: vi.fn(async (_: Record<string, unknown>) => true),
}))
vi.mock("@/lib/email", () => mail)
const relay = vi.hoisted(() => ({
  confirmToGolfer: vi.fn(async (_: Record<string, unknown>) => {}),
  knownShopEmails: vi.fn(async () => new Map()),
}))
vi.mock("@/lib/leads/relay", () => relay)

import { POST } from "@/app/api/request-fitting/route"

const GOLFER = { visitor_name: "Jo Golfer", visitor_email: "jo@golfer.test", visitor_phone: "555-0100" }
const submit = (slug = "tee-time") =>
  POST(new Request("http://x/api/request-fitting", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ shop_slug: slug, fitting_type: "irons", ...GOLFER }),
  }))
const shop = (o: Record<string, unknown> = {}) => ({
  id: "s1", name: "Tee Time", slug: "tee-time", status: "active", phone: null, website: null,
  claimed_at: "2026-11-01T00:00:00Z", owner_email: "owner@shop.test",
  listing_tier: "free", verified_expires_at: null, free_request_used_at: null, ...o,
})
const leads = () => memDb.fitting_requests ?? []

beforeEach(() => {
  resetMemDb({ shops: [shop()], fitting_requests: [] })
  vi.clearAllMocks()
})

describe("POST /api/request-fitting — one free request per shop", () => {
  it("first request: delivered as today and the allowance is used", async () => {
    expect((await submit()).status).toBe(200)
    expect(leads()[0].status).toBe("new")
    expect(memDb.shops[0].free_request_used_at).not.toBeNull()
    expect(mail.notifyNewFittingRequest).toHaveBeenCalledWith(expect.objectContaining({ ownerEmail: "owner@shop.test" }))
    expect(mail.notifyNewFittingRequest.mock.calls[0][0]).not.toHaveProperty("held")
    expect(mail.sendHeldRequestPayLink).not.toHaveBeenCalled()
    expect(leads()[0].owner_forwarded_at).toBeTruthy()
  })

  it("after the free one, an unpaid (even claimed) shop's request is held", async () => {
    memDb.shops[0].free_request_used_at = "2026-10-01T00:00:00Z"
    expect((await submit()).status).toBe(200)
    const lead = leads()[0]
    expect(lead.status).toBe("held_payment")
    expect(lead.owner_forwarded_at ?? null).toBeNull()

    // Admin alert: full golfer details, flagged HELD, never to the owner.
    const admin = mail.notifyNewFittingRequest.mock.calls[0][0]
    expect(admin).toMatchObject({ ownerEmail: null, held: { payLinkSentTo: "shop" }, ...{
      visitorName: GOLFER.visitor_name, visitorEmail: GOLFER.visitor_email, visitorPhone: GOLFER.visitor_phone,
    } })

    // Shop: pay link, and no golfer name/email/phone anywhere in the call.
    const pay = mail.sendHeldRequestPayLink.mock.calls[0][0]
    expect(pay).toMatchObject({ to: "owner@shop.test", toIsAdmin: false, slug: "tee-time" })
    const text = JSON.stringify(pay)
    for (const v of Object.values(GOLFER)) expect(text).not.toContain(v)

    // Golfer gets the existing "we'll pass it on" confirmation.
    expect(relay.confirmToGolfer).toHaveBeenCalledWith(expect.objectContaining({
      shop: expect.objectContaining({ claimed: false }),
    }))
  })

  it("no owner or contact email: the upgrade email goes to the admin", async () => {
    memDb.shops[0] = shop({ claimed_at: null, owner_email: null, contact_email: null, free_request_used_at: "2026-10-01T00:00:00Z" })
    await submit()
    expect(mail.sendHeldRequestPayLink.mock.calls[0][0]).toMatchObject({ to: "jamesbradbeer3@gmail.com", toIsAdmin: true })
    expect(mail.notifyNewFittingRequest.mock.calls[0][0]).toMatchObject({ held: { payLinkSentTo: "admin" } })
  })

  it("no owner email: the upgrade email goes to the shop's contact_email", async () => {
    memDb.shops[0] = shop({ claimed_at: null, owner_email: null, contact_email: "info@shop.test", free_request_used_at: "2026-10-01T00:00:00Z" })
    await submit()
    expect(mail.sendHeldRequestPayLink.mock.calls[0][0]).toMatchObject({ to: "info@shop.test", toIsAdmin: false })
    expect(mail.notifyNewFittingRequest.mock.calls[0][0]).toMatchObject({ held: { payLinkSentTo: "shop" } })
  })

  it("owner email wins over contact_email", async () => {
    memDb.shops[0] = shop({ contact_email: "info@shop.test", free_request_used_at: "2026-10-01T00:00:00Z" })
    await submit()
    expect(mail.sendHeldRequestPayLink.mock.calls[0][0]).toMatchObject({ to: "owner@shop.test" })
  })

  it("paid Featured shop: passes straight through, allowance untouched", async () => {
    memDb.shops[0] = shop({ listing_tier: "featured", verified_expires_at: "2099-01-01T00:00:00Z" })
    await submit()
    await submit()
    expect(leads().map((l) => l.status)).toEqual(["new", "new"])
    expect(memDb.shops[0].free_request_used_at).toBeNull()
    expect(mail.sendHeldRequestPayLink).not.toHaveBeenCalled()
  })
})
