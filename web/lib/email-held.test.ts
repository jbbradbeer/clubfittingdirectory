import { beforeEach, describe, expect, it, vi } from "vitest"

const sent = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: async (p: Record<string, unknown>) => { sent.push(p); return { error: null } } }
  },
}))

import { sendHeldRequestPayLink } from "@/lib/email"

beforeEach(() => {
  sent.length = 0
  process.env.RESEND_API_KEY = "re_test"
})

const args = { to: "owner@shop.test", toIsAdmin: false, leadId: "l1", shopName: "Tee Time", slug: "tee-time" }

describe("held-request upgrade email", () => {
  it("is BTG's short pitch, signed JB, with the shop's pay link", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    expect(await sendHeldRequestPayLink(args)).toBe(true)
    const m = sent[0]
    expect(m.to).toBe("owner@shop.test")
    const text = String(m.text)
    expect(text).toContain(
      "A golfer just requested a fitting at your shop through Club Fitting Directory. Your first request was free; to see this golfer's details and keep receiving requests, upgrade to Featured ($49/mo or $499/yr)",
    )
    expect(text).toMatch(/\/onboard\/pay\/tee-time/)
    expect(text.trim().endsWith("JB")).toBe(true)
    expect(String(m.html)).toContain("/onboard/pay/tee-time")
    vi.unstubAllEnvs()
  })

  it("never emails a real shop outside production", async () => {
    vi.stubEnv("VERCEL_ENV", "preview")
    await sendHeldRequestPayLink(args)
    expect(sent[0].to).not.toBe("owner@shop.test")
    expect(String(sent[0].subject)).toContain("meant for: owner@shop.test")
    vi.unstubAllEnvs()
  })
})
