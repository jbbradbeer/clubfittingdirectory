import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { alreadyFeaturedMessage, featuredPayUrl, signFeaturedToken, verifyFeaturedToken } from "@/lib/featured-link"

const A = "10c1b371-1d26-4ee0-8c06-935e768d8d99"
const B = "24752313-dcd6-4d9e-bf60-be910e7a13ab"

beforeEach(() => { vi.stubEnv("PORTAL_SECRET", "test-secret-one") })
afterEach(() => vi.unstubAllEnvs())

describe("signed Featured pay link", () => {
  it("round-trips the shop id", () => {
    const t = signFeaturedToken(A)!
    expect(verifyFeaturedToken(t)).toBe(A)
    expect(featuredPayUrl(A, "https://x.test")).toBe(`https://x.test/onboard/featured/${t}`)
  })

  it("rejects an edited shop id (can't pay for a different shop)", () => {
    const sigA = signFeaturedToken(A)!.split(".")[1]
    expect(verifyFeaturedToken(`${B}.${sigA}`)).toBeNull()
  })

  it("rejects bad signatures, junk and truncation", () => {
    const t = signFeaturedToken(A)!
    expect(verifyFeaturedToken(t.slice(0, -1) + (t.endsWith("0") ? "1" : "0"))).toBeNull()
    expect(verifyFeaturedToken(A)).toBeNull()
    expect(verifyFeaturedToken(`${A}.`)).toBeNull()
    expect(verifyFeaturedToken(`${A}.${"0".repeat(64)}`)).toBeNull()
    expect(verifyFeaturedToken("not-a-token")).toBeNull()
    expect(verifyFeaturedToken(undefined)).toBeNull()
    expect(verifyFeaturedToken(t + "x".repeat(200))).toBeNull()
  })

  it("a link signed with another secret is rejected", () => {
    const t = signFeaturedToken(A)!
    vi.stubEnv("PORTAL_SECRET", "different-secret")
    expect(verifyFeaturedToken(t)).toBeNull()
  })

  it("fails closed with no secret, and prefers FEATURED_LINK_SECRET", () => {
    const t = signFeaturedToken(A)!
    vi.stubEnv("FEATURED_LINK_SECRET", "dedicated")
    expect(verifyFeaturedToken(t)).toBeNull()
    vi.stubEnv("FEATURED_LINK_SECRET", "")
    vi.stubEnv("PORTAL_SECRET", "")
    expect(signFeaturedToken(A)).toBeNull()
    expect(featuredPayUrl(A)).toBeNull()
    expect(verifyFeaturedToken(t)).toBeNull()
  })

  it("won't sign a non-uuid", () => {
    expect(signFeaturedToken("tee-time")).toBeNull()
  })
})

describe("alreadyFeaturedMessage", () => {
  const now = new Date("2026-12-11T00:00:00Z")
  it("blocks live monthly and annual with runway, allows lapsed/free/near-renewal", () => {
    expect(alreadyFeaturedMessage({ listing_tier: "featured", verified_expires_at: "2027-01-01T00:00:00Z", verified_plan: "monthly" }, now)).toMatch(/monthly/)
    expect(alreadyFeaturedMessage({ listing_tier: "featured", verified_expires_at: "2027-12-01T00:00:00Z", verified_plan: "annual" }, now)).toMatch(/Renewal opens/)
    expect(alreadyFeaturedMessage({ listing_tier: "featured", verified_expires_at: "2027-01-01T00:00:00Z", verified_plan: "annual" }, now)).toBeNull()
    expect(alreadyFeaturedMessage({ listing_tier: "free", verified_expires_at: null, verified_plan: null }, now)).toBeNull()
    expect(alreadyFeaturedMessage({ listing_tier: "featured", verified_expires_at: "2026-12-01T00:00:00Z", verified_plan: "monthly" }, now)).toBeNull()
  })
})
