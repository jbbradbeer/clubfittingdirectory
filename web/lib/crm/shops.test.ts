import { describe, expect, it } from "vitest"
import { combineGolfers } from "@/lib/crm/leads"
import { needsAction } from "@/lib/crm/needs-action"
import { buildShopRows, filterShops, notesForShop, unlinkedRows, unlistedSubmissions, verificationStatus, shopContactFor } from "@/lib/crm/shops"
import { buildTimeline, recentActivity, shopTimeline } from "@/lib/crm/timeline"
import {
  NOW, claim, crm, event, inquiry, lead, note, request, shop, submission, uid, update, verification,
} from "@/lib/test/crm-fixtures"

const build = (o: Parameters<typeof crm>[0]) => {
  const data = crm(o)
  const golfers = combineGolfers(data, NOW)
  const timeline = buildTimeline(data, golfers)
  return { data, golfers, timeline, rows: buildShopRows(data, golfers, timeline), actions: needsAction(data, golfers, NOW) }
}

describe("verification status, first match wins", () => {
  const claimed = { status: "active", claimed_at: "2026-06-01T00:00:00Z" }
  const plain = { status: "active", claimed_at: null }
  const pitch = (status: string, do_not_pitch = false) => ({ status, do_not_pitch })
  const pending = [{ review_status: "new" }]

  it("inactive beats declined", () => {
    expect(verificationStatus({ ...claimed, status: "inactive" }, pitch("declined"), [], [])).toBe("inactive")
    expect(verificationStatus(claimed, pitch("inactive"), [], [])).toBe("inactive")
  })
  it("declined beats verified", () => {
    expect(verificationStatus(claimed, pitch("declined"), [], [])).toBe("declined")
    expect(verificationStatus(plain, pitch("pitched", true), [{ status: "declined" }], [])).toBe("declined")
  })
  it("do not pitch alone isn't a decline", () => {
    expect(verificationStatus(plain, pitch("unknown", true), [{ status: "open" }], [])).toBe("unclaimed")
  })
  it("verified beats claim pending, which beats unclaimed", () => {
    expect(verificationStatus(claimed, null, [], pending)).toBe("verified")
    expect(verificationStatus(plain, null, [], pending)).toBe("claim_pending")
    expect(verificationStatus(plain, pitch("verified"), [], [{ review_status: "rejected" }])).toBe("unclaimed")
  })
  it("ignores the Google `verified` flag", () => {
    expect(verificationStatus({ ...plain, verified: true } as typeof plain, null, [], [])).toBe("unclaimed")
  })
})

describe("shop rows", () => {
  it("counts a rerouted request for both shops, open only where it is now, and skips tests", () => {
    const { rows } = build({
      shops: [shop(), shop({ id: uid(102), name: "Shop Two" })],
      leads: [
        lead({ shop_id: uid(102), shop_name: "Shop Two", rerouted_from_shop_id: uid(101) }),
        lead({ id: uid(2), golfer_email: "b@example.test", hidden_at: "2026-06-19T00:00:00Z" }),
      ],
      requests: [request({ id: uid(52), visitor_email: "c@example.test", status: "closed" })],
    })
    const counts = Object.fromEntries(rows.map((r) => [r.shop.name, [r.leadsReceived, r.openLeads]]))
    expect(counts).toEqual({ "Shop One": [2, 0], "Shop Two": [1, 1] })
  })
  it("includes only shops that interacted with us", () => {
    const { rows } = build({
      shops: [shop(), shop({ id: uid(102), free_request_used_at: "2026-06-01T00:00:00Z" }), shop({ id: uid(103) })],
      verifications: [verification({ shop_id: uid(103) })],
    })
    expect(rows.map((r) => r.shop.id).sort()).toEqual([uid(102), uid(103)])
  })
  it("doesn't count a shop that only ever got a test request", () => {
    expect(build({ shops: [shop()], requests: [request({ crm_hidden_at: "2026-06-19T00:00:00Z" })] }).rows).toEqual([])
  })
  it("shows the owner's address, then the public contact, then the newest claimant", () => {
    const email = (o: Parameters<typeof shop>[0]) => build({
      shops: [shop(o)],
      claims: [claim({ claimant_email: "new@example.test" }), claim({ id: uid(202), claimant_email: "old@example.test", created_at: "2026-01-01T00:00:00Z" })],
    }).rows[0].ownerEmail
    expect(email({ owner_email: "o@example.test", contact_email: "c@example.test" })).toBe("o@example.test")
    expect(email({ contact_email: "c@example.test" })).toBe("c@example.test")
    expect(email({})).toBe("new@example.test")
  })
  it("filters, searches and sorts by last activity", () => {
    const { rows } = build({
      shops: [shop({ claimed_at: "2026-06-02T00:00:00Z" }), shop({ id: uid(102), name: "Shop Two", city: "Elsewhere" })],
      updates: [update({ shop_id: uid(102) })],
    })
    const names = (f: Parameters<typeof filterShops>[1]) => filterShops(rows, f).rows.map((r) => r.shop.name)
    expect(names({})).toEqual(["Shop Two", "Shop One"])
    expect(names({ statuses: ["verified"] })).toEqual(["Shop One"])
    expect(names({ updates: true })).toEqual(["Shop Two"])
    expect(names({ q: "elsewhere" })).toEqual(["Shop Two"])
    expect(filterShops(rows, { statuses: ["verified"] }).statusCounts).toMatchObject({ verified: 1, unclaimed: 1 })
  })
})

describe("notes", () => {
  it("drops replaced notes and keeps ones written before an inquiry was linked", () => {
    const data = crm({
      inquiries: [inquiry()],
      notes: [
        note({ shop_id: uid(101) }),
        note({ id: uid(802), shop_id: uid(101), supersedes: uid(801), created_at: "2026-06-19T13:00:00Z" }),
        note({ id: uid(803), inquiry_id: uid(501) }),
        note({ id: uid(804), shop_id: uid(102) }),
      ],
    })
    expect(notesForShop(data, uid(101)).map((n) => n.id)).toEqual([uid(802), uid(803)])
  })
})

describe("timeline", () => {
  it("prefers the log over history worked out from the same record", () => {
    const parts = { shops: [shop()], claims: [claim()] }
    const labels = (o: object) => shopTimeline(build({ ...parts, ...o }).timeline, uid(101)).map((i) => i.label)
    expect(labels({})).toEqual(["Claim submitted"])
    const logged = event({ entity_type: "claim", entity_id: uid(201), shop_id: uid(101), event_type: "claim_submitted" })
    expect(labels({ events: [logged] })).toEqual(["Claim submitted"])
  })
  it("doesn't invent a date for an old rejection", () => {
    const { timeline } = build({ shops: [shop()], claims: [claim({ review_status: "rejected" })] })
    expect(timeline.map((i) => [i.label, i.at])).toEqual([["Claim submitted (later rejected)", "2026-06-10T12:00:00.000Z"]])
  })
  it("shows one published entry when approval logged it twice", () => {
    const published = { entity_type: "submission", entity_id: uid(301), event_type: "submission_published" }
    const { timeline } = build({
      shops: [shop()],
      submissions: [submission({ review_status: "approved", published_shop_id: uid(101), published_at: "2026-06-19T12:00:01Z" })],
      events: [event(published), event({ ...published, id: uid(702), shop_id: uid(101) })],
    })
    expect(timeline.filter((i) => i.label.startsWith("Submission published")).map((i) => i.id)).toEqual([uid(702)])
  })
  it("shows a reroute on both shops, with names instead of ids", () => {
    const { timeline } = build({
      shops: [shop(), shop({ id: uid(102), name: "Shop Two" })],
      leads: [lead({ shop_id: uid(102), shop_name: "Shop Two" })],
      events: [event({ event_type: "lead_rerouted", cfd_lead_id: uid(1), shop_id: uid(102), from_value: uid(101), to_value: uid(102) })],
    })
    for (const id of [uid(101), uid(102)]) {
      expect(shopTimeline(timeline, id).map((i) => i.label)).toContain("Matched shop changed from Shop One to Shop Two")
    }
  })
  it("feeds the overview 30 items at most, without tests or golfer names", () => {
    const { timeline } = build({
      requests: Array.from({ length: 40 }, (_, i) => request({ id: uid(1000 + i), visitor_email: `g${i}@example.test` })),
      leads: [lead({ id: uid(9), golfer_email: "z@example.test", ref: "HID", hidden_at: "2026-06-19T00:00:00Z" })],
    })
    const feed = recentActivity(timeline)
    expect(feed).toHaveLength(30)
    expect(feed.some((i) => i.golferRef === "HID")).toBe(false)
    expect(JSON.stringify(feed)).not.toContain("Golfer A")
  })
})

describe("rows without a listing", () => {
  it("groups unlinked rows and unlisted submissions", () => {
    const data = crm({
      inquiries: [inquiry({ shop_id: null }), inquiry({ id: uid(502) })],
      verifications: [verification({ shop_id: null })],
      submissions: [
        submission(), submission({ id: uid(302), review_status: "rejected" }),
        submission({ id: uid(303), review_status: "approved" }),
        submission({ id: uid(304), review_status: "approved", published_shop_id: uid(101) }),
      ],
    })
    expect(unlinkedRows(data).map((r) => r.kind)).toEqual(["inquiry", "verification"])
    expect(unlistedSubmissions(data.submissions).map((s) => s.id).sort()).toEqual([uid(301), uid(303)])
  })
})

describe("needs action", () => {
  const reasons = (o: Parameters<typeof crm>[0]) => build(o).actions.map((a) => a.reason)

  it("lists a request once with every reason it needs attention", () => {
    const actions = build({
      requests: [request({ status: "held_payment", created_at: "2026-06-01T00:00:00Z", preferred_date: "2026-06-21" })],
    }).actions
    expect(actions).toHaveLength(1)
    expect(actions[0].reason).toBe(
      "new request, held: shop used its free request, no activity for 7+ days, preferred date in 1 day",
    )
    expect(JSON.stringify(actions)).not.toMatch(/Golfer A|example\.test/)
  })
  it("leaves out recent intros, closed requests and tests", () => {
    expect(reasons({
      leads: [lead({ status: "intro_sent" }), lead({ id: uid(2), status: "closed", received_at: "2026-01-01T00:00:00Z" }),
        lead({ id: uid(3), hidden_at: "2026-06-19T00:00:00Z" })],
    })).toEqual([])
  })
  it("flags claims, submissions, updates and inquiries that are waiting", () => {
    expect(reasons({
      shops: [shop()], claims: [claim()], updates: [update(), update({ id: uid(402), review_status: "done" })],
      submissions: [submission(), submission({ id: uid(302), review_status: "approved" })],
      inquiries: [inquiry({ status: "waiting" }), inquiry({ id: uid(502), status: "resolved" })],
    })).toEqual([
      "claim waiting for review", "new shop waiting for review", "approved, but no listing is linked to it",
      "listing update requested", "listing inquiry is waiting",
    ])
  })
  it("drops a declined inquiry with no listing from needs action", () => {
    expect(reasons({ inquiries: [inquiry({ shop_id: null, status: "declined" })] })).toEqual([])
    expect(reasons({ inquiries: [inquiry({ shop_id: null, status: "resolved" })] })).toEqual([
      "inquiry row isn't linked to a listing",
    ])
  })
  it("flags unlinked rows once, and claimed shops the tracker is missing", () => {
    expect(reasons({
      shops: [shop({ claimed_at: "2026-06-01T00:00:00Z" })],
      inquiries: [inquiry({ shop_id: null })], verifications: [verification({ shop_id: null })],
    })).toEqual([
      "listing inquiry is open, and isn't linked to a listing", "verification row isn't linked to a listing",
      "claimed, but has no verification row in the tracker",
    ])
    expect(reasons({ shops: [shop({ claimed_at: "2026-06-01T00:00:00Z" })], verifications: [verification()] })).toEqual([])
  })
})

describe("shopContactFor", () => {
  it("uses the owner email, then the contact email, else null", () => {
    expect(shopContactFor({ owner_email: "owner@example.test", contact_email: "listing@example.test" })).toBe("owner@example.test")
    expect(shopContactFor({ owner_email: null, contact_email: "listing@example.test" })).toBe("listing@example.test")
    expect(shopContactFor({ owner_email: "  ", contact_email: null })).toBeNull()
  })
})
