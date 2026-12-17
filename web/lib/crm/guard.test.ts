import { describe, expect, it } from "vitest"
import { crmWritesAllowed } from "@/lib/crm/guard"
import { dayET, daysUntil, fmtTs, toInstant } from "@/lib/crm/dates"

describe("CRM write guard", () => {
  it("allows writes in production", () => {
    expect(crmWritesAllowed({ VERCEL_ENV: "production" })).toBe(true)
  })
  it.each([["preview"], ["development"], [undefined]])("blocks writes when VERCEL_ENV=%s", (env) => {
    expect(crmWritesAllowed({ VERCEL_ENV: env })).toBe(false)
  })
  it("opens on a preview only for the exact opt-in value", () => {
    expect(crmWritesAllowed({ VERCEL_ENV: "preview", CRM_PREVIEW_WRITES: "allow" })).toBe(true)
    expect(crmWritesAllowed({ VERCEL_ENV: "preview", CRM_PREVIEW_WRITES: "1" })).toBe(false)
  })
})

describe("CRM dates are New York dates", () => {
  it("puts a late-evening timestamp on the right day", () => {
    expect(dayET("2026-06-18T03:00:00Z")).toBe("2026-06-17")
    expect(fmtTs("2026-06-18T03:00:00Z")).toBe("Jun 17, 2026")
  })
  it("keeps date-only values on their own day, winter and summer", () => {
    expect(fmtTs(toInstant("2026-01-15"))).toBe("Jan 15, 2026")
    expect(fmtTs(toInstant("2026-07-15"))).toBe("Jul 15, 2026")
  })
  it("counts calendar days from today", () => {
    expect(daysUntil("2026-06-21", new Date("2026-06-20T03:00:00Z"))).toBe(2)
    expect(daysUntil("soon", new Date())).toBeNull()
  })
})
