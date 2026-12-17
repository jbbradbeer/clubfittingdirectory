import { describe, expect, it } from "vitest"
import { combineGolfers, filterGolfers, findGolfer, parseGolferKey, preferredDateFlag, resolveStage } from "@/lib/crm/leads"
import { NOW, crm, event, lead, note, request, shop, uid } from "@/lib/test/crm-fixtures"

const combine = (o: Parameters<typeof crm>[0]) => combineGolfers(crm(o), NOW)

describe("combining form and email requests", () => {
  it("shows an explicitly linked pair once, even when the emails differ", () => {
    const rows = combine({
      leads: [lead({ fitting_request_id: uid(51), golfer_email: "other@example.test" })],
      requests: [request()],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: `cfd:${uid(1)}`, ref: "L01", source: "both" })
  })
  it("falls back to the same email (any case) within 3 days", () => {
    const rows = combine({ leads: [lead({ golfer_email: "A@Example.test" })], requests: [request()] })
    expect(rows).toHaveLength(1)
  })
  it("keeps them apart beyond 3 days", () => {
    const rows = combine({ leads: [lead()], requests: [request({ created_at: "2026-06-15T13:00:00Z" })] })
    expect(rows).toHaveLength(2)
  })
  it("links one to one: the closest in time wins, the other stays its own row", () => {
    const rows = combine({
      leads: [lead()],
      requests: [request({ id: uid(52), created_at: "2026-06-16T13:00:00Z" }), request()],
    })
    expect(rows.map((r) => r.key).sort()).toEqual([`cfd:${uid(1)}`, `fr:${uid(52)}`])
    expect(rows.find((r) => r.lead)?.request?.id).toBe(uid(51))
  })
  it("never borrows a request that belongs to another record", () => {
    const rows = combine({
      leads: [lead(), lead({ id: uid(2), ref: "L02", fitting_request_id: uid(51) })],
      requests: [request()],
    })
    expect(rows.find((r) => r.ref === "L01")?.request).toBeNull()
  })
  it("shows a form-only request as one row with a ref from its id", () => {
    const [row] = combine({ requests: [request({ id: "abcdef12-0000-4000-8000-000000000000" })] })
    expect(row).toMatchObject({ ref: "F-abcdef", source: "form", summary: "Driver", location: null })
  })
  it("shows an email-only request as one row", () => {
    const rows = combine({ leads: [lead()] })
    expect(rows).toHaveLength(1)
    expect(rows[0].source).toBe("email")
  })
  it("calls a record the CRM made from a form request Form, not Form + email", () => {
    const [row] = combine({
      leads: [lead({ source: "form", thread_count: 0, fitting_request_id: uid(51) })], requests: [request()],
    })
    expect(row.source).toBe("form")
  })
  it("uses the record's shop over the form's", () => {
    const [row] = combine({
      leads: [lead({ shop_id: uid(102), shop_name: "Shop Two" })], requests: [request()],
    })
    expect(row).toMatchObject({ shopId: uid(102), shopName: "Shop Two" })
  })
})

describe("stage", () => {
  it("follows the CRM record over the form", () => {
    expect(resolveStage({ status: "intro_sent" }, { status: "booked", outcome: "booked" })).toBe("intro_sent")
  })
  it.each([
    ["new", "new"], ["held_payment", "new"], ["contacted", "intro_sent"], ["booked", "fitting_booked"], ["closed", "closed"],
  ])("maps form status %s to %s", (status, stage) => {
    expect(resolveStage(null, { status, outcome: null })).toBe(stage)
  })
  it("treats a booked outcome as fitting booked", () => {
    expect(resolveStage(null, { status: "contacted", outcome: "booked" })).toBe("fitting_booked")
  })
  it("marks a held request as held, and still new", () => {
    const [row] = combine({ requests: [request({ status: "held_payment" })] })
    expect(row).toMatchObject({ stage: "new", held: true })
  })
})

describe("tests and hidden rows", () => {
  const requests = [
    request({ id: uid(52), shop_name: "TEST shop", visitor_email: "tester@example.test" }),
    request({ id: uid(53), visitor_email: "Tester@example.test" }),
    request({ id: uid(54), shop_name: "Testarossa Golf", visitor_email: "b@example.test" }),
    request({ id: uid(55), visitor_email: "c@example.test", crm_hidden_at: "2026-06-19T00:00:00Z" }),
  ]
  const rows = combine({ requests, leads: [lead({ hidden_at: "2026-06-19T00:00:00Z" })] })

  it("spots TEST rows, others from the same address, and rows marked hidden", () => {
    const hidden = Object.fromEntries(rows.map((r) => [r.request?.id ?? r.ref, r.hidden]))
    expect(hidden).toEqual({ [uid(52)]: "auto", [uid(53)]: "auto", [uid(54)]: null, [uid(55)]: "marked", L01: "marked" })
  })
  it("leaves them out by default and shows them on request", () => {
    expect(filterGolfers(rows, {}, new Map()).rows).toHaveLength(1)
    expect(filterGolfers(rows, { showHidden: true }, new Map()).rows).toHaveLength(5)
  })
})

describe("last activity", () => {
  it("takes the latest of dates, events and notes on either half", () => {
    const base = { leads: [lead({ last_activity_on: "2026-06-18" })], requests: [request()] }
    expect(combine(base)[0].lastActivity).toBe("2026-06-18T14:00:00.000Z")
    expect(combine({ ...base, events: [event({ cfd_lead_id: uid(1) })] })[0].lastActivity).toBe("2026-06-19T12:00:00.000Z")
    const noted = combine({ ...base, notes: [note({ fitting_request_id: uid(51), created_at: "2026-06-20T01:00:00Z" })] })
    expect(noted[0].lastActivity).toBe("2026-06-20T01:00:00.000Z")
  })
  it("calls an open request stale after 7 days, but never a closed one", () => {
    const stale = (o: Parameters<typeof lead>[0]) => combine({ leads: [lead(o)] })[0].stale
    expect(stale({ received_at: "2026-06-13T15:59:00Z" })).toBe(true)
    expect(stale({ received_at: "2026-06-13T17:00:00Z" })).toBe(false)
    expect(stale({ received_at: "2026-05-01T00:00:00Z", status: "closed" })).toBe(false)
  })
})

describe("preferred date", () => {
  const flag = (preferred_date: string | null, status = "new") =>
    preferredDateFlag(combine({ requests: [request({ preferred_date, status })] })[0], NOW)
  it("flags a date within 3 days, today, or gone", () => {
    expect(flag("2026-06-23")).toBe("preferred date in 3 days")
    expect(flag("2026-06-20")).toBe("preferred date is today")
    expect(flag("2026-06-19")).toBe("preferred date has passed")
  })
  it("ignores later dates, free text and closed requests", () => {
    expect(flag("2026-06-24")).toBeNull()
    expect(flag("any weekend")).toBeNull()
    expect(flag(null)).toBeNull()
    expect(flag("2026-06-19", "closed")).toBeNull()
  })
})

describe("filters, search and sort", () => {
  const shops = new Map([shop(), shop({ id: uid(102), name: "Pat's Shop", state_code: "TX" })].map((s) => [s.id, s]))
  const rows = combine({
    leads: [
      lead({ received_at: "2026-06-18T03:00:00Z" }), // Jun 17 in New York
      lead({ id: uid(2), ref: "L02", golfer_name: "Golfer B", golfer_email: "b@example.test", shop_id: uid(102),
        shop_name: null, rerouted_from_shop_id: uid(101), status: "closed", closed_reason: "cold", received_at: "2026-06-19T12:00:00Z" }),
    ],
  })
  const refs = (f: Parameters<typeof filterGolfers>[1]) => filterGolfers(rows, f, shops).rows.map((r) => r.ref)

  it("searches name, email, shop and ref", () => {
    expect(refs({ q: "golfer b" })).toEqual(["L02"])
    expect(refs({ q: "a@example" })).toEqual(["L01"])
    expect(refs({ q: "pat’s" })).toEqual(["L02"])
    expect(refs({ q: "l01" })).toEqual(["L01"])
  })
  it("treats pattern characters as plain text", () => {
    expect(refs({ q: ".+" })).toEqual([])
    expect(() => refs({ q: "((a[" })).not.toThrow()
  })
  it("filters by stage while counting every stage", () => {
    const out = filterGolfers(rows, { stages: ["closed"] }, shops)
    expect(out.rows.map((r) => r.ref)).toEqual(["L02"])
    expect(out.stageCounts).toEqual({ new: 1, intro_sent: 0, fitting_booked: 0, closed: 1 })
  })
  it("filters by state, New York date, closed reason, and either shop", () => {
    expect(refs({ state: "TX" })).toEqual(["L02"])
    expect(refs({ to: "2026-06-17" })).toEqual(["L01"])
    expect(refs({ from: "2026-06-18" })).toEqual(["L02"])
    expect(refs({ closedReason: "cold" })).toEqual(["L02"])
    expect(refs({ shop: uid(101) })).toEqual(["L02", "L01"])
  })
  it("sorts newest first, or by stage", () => {
    expect(refs({})).toEqual(["L02", "L01"])
    expect(refs({ sort: "stage" })).toEqual(["L01", "L02"])
  })
})

describe("keys", () => {
  it("accepts only our two key shapes", () => {
    expect(parseGolferKey(`cfd:${uid(1)}`)).toEqual({ kind: "cfd", id: uid(1) })
    for (const bad of ["", uid(1), "cfd:1", `x:${uid(1)}`, `cfd:${uid(1)}\n`, `cfd:${uid(1)},id.eq.2`]) {
      expect(parseGolferKey(bad)).toBeNull()
    }
  })
  it("finds a request by its old form key after it gets a record", () => {
    const rows = combine({ leads: [lead({ fitting_request_id: uid(51) })], requests: [request()] })
    expect(findGolfer(rows, `fr:${uid(51)}`)?.key).toBe(`cfd:${uid(1)}`)
  })
})
