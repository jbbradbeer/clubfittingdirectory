import { beforeEach, describe, expect, it, vi } from "vitest"
import { memDb, memState, resetMemDb } from "@/lib/test/memory-supabase"

vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: (await import("@/lib/test/memory-supabase")).memClient,
}))

import { heldEmailRecipient, isPaidFeatured, returnAllowance, takeAllowance } from "@/lib/leads/allowance"
import { summarizeAllowance } from "@/lib/leads/allowance-summary"

const NOW = new Date("2026-12-11T12:00:00Z")
const shop = (o: Record<string, unknown> = {}) => ({
  id: "s1", name: "Tee Time", slug: "tee-time", listing_tier: "free", verified_expires_at: null,
  free_request_used_at: null, claimed_at: null, ...o,
})

beforeEach(() => resetMemDb({ shops: [shop()] }))

describe("isPaidFeatured", () => {
  it("is the Stripe-backed Featured tier only", () => {
    expect(isPaidFeatured({ id: "s", listing_tier: "featured", verified_expires_at: "2027-01-01T00:00:00Z" }, NOW)).toBe(true)
    expect(isPaidFeatured({ id: "s", listing_tier: "featured", verified_expires_at: "2026-12-01T00:00:00Z" }, NOW)).toBe(false)
    expect(isPaidFeatured({ id: "s", listing_tier: "free", verified_expires_at: null }, NOW)).toBe(false)
    expect(isPaidFeatured({ id: "s", listing_tier: "basic", verified_expires_at: "2027-01-01T00:00:00Z" }, NOW)).toBe(false)
  })
})

describe("takeAllowance", () => {
  it("gives the first request free and marks it used", async () => {
    const a = await takeAllowance(shop(), NOW)
    expect(a).toEqual({ decision: "free", stamp: NOW.toISOString() })
    expect(memDb.shops[0].free_request_used_at).toBe(NOW.toISOString())
  })

  it("holds every request after the free one, even for a claimed shop", async () => {
    memDb.shops[0].claimed_at = "2026-11-01T00:00:00Z"
    await takeAllowance(shop(), NOW)
    expect((await takeAllowance(shop(), NOW)).decision).toBe("held")
    expect((await takeAllowance(shop(), NOW)).decision).toBe("held")
  })

  it("only one of two simultaneous requests gets the free one", async () => {
    const [a, b] = await Promise.all([takeAllowance(shop(), NOW), takeAllowance(shop(), NOW)])
    expect([a.decision, b.decision].sort()).toEqual(["free", "held"])
  })

  it("passes paid Featured shops through without using the allowance", async () => {
    const paid = shop({ listing_tier: "featured", verified_expires_at: "2027-06-01T00:00:00Z" })
    memDb.shops[0].free_request_used_at = "2026-10-01T00:00:00Z"
    expect((await takeAllowance(paid, NOW)).decision).toBe("paid")
    memDb.shops[0].free_request_used_at = null
    expect((await takeAllowance(paid, NOW)).decision).toBe("paid")
    expect(memDb.shops[0].free_request_used_at).toBeNull()
  })

  it("a lapsed Featured shop is back on the allowance", async () => {
    memDb.shops[0].free_request_used_at = "2026-10-01T00:00:00Z"
    const lapsed = shop({ listing_tier: "featured", verified_expires_at: "2026-12-01T00:00:00Z" })
    expect((await takeAllowance(lapsed, NOW)).decision).toBe("held")
  })

  it("fails open (delivers as today) when the allowance can't be read", async () => {
    memState.failTable = "shops"
    expect(await takeAllowance(shop(), NOW)).toEqual({ decision: "free", stamp: null })
  })

  it("returns the free request if the save failed", async () => {
    const a = await takeAllowance(shop(), NOW)
    if (a.decision !== "free" || !a.stamp) throw new Error("expected free")
    await returnAllowance("s1", a.stamp)
    expect(memDb.shops[0].free_request_used_at).toBeNull()
    // ...but never clears a stamp it didn't set
    memDb.shops[0].free_request_used_at = "2026-01-01T00:00:00Z"
    await returnAllowance("s1", a.stamp)
    expect(memDb.shops[0].free_request_used_at).toBe("2026-01-01T00:00:00Z")
  })
})

describe("summarizeAllowance (admin table)", () => {
  it("shows free used, paid and held count per shop, held first", () => {
    const rows = summarizeAllowance(
      [
        shop({ id: "a", name: "Alpha", free_request_used_at: "2026-10-01T00:00:00Z" }),
        shop({ id: "b", name: "Bravo", free_request_used_at: "2026-10-01T00:00:00Z" }),
        shop({ id: "c", name: "Charlie", listing_tier: "featured", verified_expires_at: "2027-01-01T00:00:00Z" }),
      ],
      ["b", "b", null],
      NOW,
    )
    expect(rows.map((r) => [r.name, r.freeUsed, r.paid, r.held])).toEqual([
      ["Bravo", true, false, 2],
      ["Alpha", true, false, 0],
      ["Charlie", false, true, 0],
    ])
  })
})

describe("heldEmailRecipient (who gets the upgrade email)", () => {
  const admin = "admin@cfd.test"
  it("owner_email first", () => {
    expect(heldEmailRecipient({ owner_email: "owner@shop.test", contact_email: "info@shop.test" }, admin))
      .toEqual({ to: "owner@shop.test", via: "owner" })
  })
  it("then the shop's contact_email", () => {
    expect(heldEmailRecipient({ owner_email: null, contact_email: "info@shop.test" }, admin))
      .toEqual({ to: "info@shop.test", via: "contact" })
    expect(heldEmailRecipient({ owner_email: "  ", contact_email: "info@shop.test" }, admin).via).toBe("contact")
  })
  it("then the admin address", () => {
    expect(heldEmailRecipient({ owner_email: null, contact_email: null }, admin)).toEqual({ to: admin, via: "admin" })
    expect(heldEmailRecipient({ owner_email: "", contact_email: " " }, admin).via).toBe("admin")
  })
})
