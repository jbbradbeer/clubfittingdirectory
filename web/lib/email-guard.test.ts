import { describe, expect, it } from "vitest"
import { guardRecipients, realSendsAllowed } from "@/lib/email-guard"

const msg = { to: "owner@shop.com", cc: "admin@x.com", subject: "Hi", html: "<p>x</p>" }

describe("email guard", () => {
  it("sends to real recipients only in production", () => {
    expect(realSendsAllowed({ VERCEL_ENV: "production" })).toBe(true)
    expect(guardRecipients(msg, "admin@x.com", { VERCEL_ENV: "production" })).toEqual(msg)
  })

  it.each([["preview"], ["development"], [undefined]])("redirects to admin when VERCEL_ENV=%s", (env) => {
    const out = guardRecipients(msg, "admin@x.com", { VERCEL_ENV: env })
    expect(out.to).toBe("admin@x.com")
    expect(out).not.toHaveProperty("cc")
    expect(out.subject).toContain("meant for: owner@shop.com, admin@x.com")
    expect(out.html).toBe(msg.html)
  })
})
