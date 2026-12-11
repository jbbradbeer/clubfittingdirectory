import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { FREE_PERKS } from "@/lib/plans"
import { buildShopMessage } from "@/lib/leads/message"

const RULE = "Your first golfer fitting request is free; after that, requests need Featured ($49/mo or $499/yr)."
const read = (p: string) => readFileSync(path.resolve(__dirname, "..", p), "utf8").replace(/\s+/g, " ")

describe("shop-facing copy matches the one-free-request rule", () => {
  it("the free perk states the rule", () => {
    expect(FREE_PERKS.map((p) => p.body)).toContain(RULE)
    expect(JSON.stringify(FREE_PERKS)).not.toMatch(/straight to your inbox|No charge, no middleman/i)
  })

  it("the unclaimed-shop email says it, signed JB, and no longer promises free forwarding", () => {
    const m = buildShopMessage({ shopName: "Tee Time", shopSlug: "tee-time", fittingType: "irons", preferredDate: null, preferredTime: null, notes: null })
    expect(m.claim).toContain(RULE)
    expect(m.claim).toMatch(/— JB$/)
    expect(m.claim).not.toMatch(/straight to you/i)
  })

  it.each([
    "app/for-shops/page.tsx",
    "app/claim/[slug]/page.tsx",
    "components/submit/ClaimShopForm.tsx",
    "app/onboard/pay/[slug]/page.tsx",
    "lib/plans.ts",
    "lib/leads/message.ts",
  ])("%s has no leftover 'straight to your inbox' / lead-forwarding promise", (file) => {
    const src = read(file)
    expect(src).not.toMatch(/straight to (your|the email|you\b)|forwards straight|lead forwarding|Lead forwarding/)
  })

  it("for-shops and claim pages state the rule", () => {
    expect(read("app/for-shops/page.tsx")).toContain(RULE)
    expect(read("app/claim/[slug]/page.tsx")).toContain("Your first golfer fitting request is free; after that, requests need Featured ($49/mo or $499/yr)")
    expect(read("components/submit/ClaimShopForm.tsx")).toContain("after that, requests need Featured ($49/mo or $499/yr)")
  })

  it("golfer-facing copy is untouched", () => {
    expect(read("components/booking/RequestFittingButton.tsx")).toContain("go straight to the shop's owner")
  })
})
