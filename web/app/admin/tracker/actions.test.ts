import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { memClient, memDb, memState, resetMemDb } from "@/lib/test/memory-supabase"
import { uid } from "@/lib/test/crm-fixtures"

const { admin, revalidate } = vi.hoisted(() => ({ admin: { ok: true }, revalidate: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ isAdmin: async () => admin.ok }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => memClient() }))
vi.mock("next/cache", () => ({ revalidatePath: revalidate }))
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) },
}))

import * as actions from "@/app/admin/tracker/actions"

const form = (fields: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}
const LEAD = `cfd:${uid(1)}`
const FORM_ONLY = `fr:${uid(52)}`

const seed = () => ({
  shops: [
    { id: uid(101), slug: "shop-one", name: "Shop One", city: "Sampletown", state_code: "OH", status: "active", claimed_at: null,
      owner_email: "one-owner@example.test", contact_email: null },
    { id: uid(102), slug: "shop-two", name: "Shop Two", city: "Sampletown", state_code: "OH", status: "active", claimed_at: "2026-06-02T01:00:00Z",
      owner_email: null, contact_email: "two-contact@example.test" },
    { id: uid(104), slug: "shop-nocontact", name: "Shop No Contact", city: "Sampletown", state_code: "OH", status: "active", claimed_at: null,
      owner_email: null, contact_email: null },
    { id: uid(103), slug: "shop-gone", name: "Shop Gone", city: "Sampletown", state_code: "OH", status: "inactive", claimed_at: null },
  ],
  cfd_leads: [{
    id: uid(1), ref: "L01", status: "new", closed_reason: null, shop_id: uid(101), shop_name: "Shop One", hidden_at: null,
    golfer_email: "a@example.test", received_at: "2026-06-18T14:00:00Z", fitting_request_id: null,
    rerouted_from_shop_id: null, rerouted_from_shop_name: null, shop_contact: "Shop One desk (one-desk@example.test)",
  }],
  fitting_requests: [
    { id: uid(51), status: "new", outcome: null, shop_id: uid(101), shop_name: "Shop One", visitor_name: "Golfer A",
      visitor_email: "a@example.test", visitor_phone: null, created_at: "2026-06-18T13:00:00Z", crm_hidden_at: null },
    { id: uid(52), status: "contacted", outcome: null, shop_id: uid(101), shop_name: "Shop One", visitor_name: "Golfer B",
      visitor_email: "b@example.test", visitor_phone: "555-0100", created_at: "2026-06-19T13:00:00Z", crm_hidden_at: null,
      notes: "Private message text" },
  ],
  cfd_shop_inquiries: [{ id: uid(501), shop_id: null, shop_name: "Shop Two", status: "open" }],
  shop_submissions: [
    { id: uid(302), name: "Sample Submission", review_status: "approved", published_shop_id: null, published_at: null },
    { id: uid(303), name: "Sample Pending", review_status: "new", published_shop_id: null, published_at: null },
    { id: uid(304), name: "Sample Linked", review_status: "approved", published_shop_id: uid(101), published_at: "2026-06-01T00:00:00Z" },
  ],
  cfd_shop_verification: [{ id: uid(601), shop_id: uid(101), shop_name: "Shop One", status: "pitched", do_not_pitch: false }],
})

beforeEach(() => {
  admin.ok = true
  revalidate.mockClear()
  vi.stubEnv("VERCEL_ENV", "production")
  vi.stubEnv("CRM_PREVIEW_WRITES", "")
  resetMemDb(seed())
})
afterEach(() => vi.unstubAllEnvs())

const events = () => memDb.cfd_crm_events ?? []

describe("every CRM action", () => {
  const all: [keyof typeof actions, Record<string, string>][] = [
    ["setLeadStage", { key: LEAD, stage: "intro_sent" }],
    ["setLeadShop", { key: LEAD, slug: "shop-two" }],
    ["hideLead", { key: LEAD }],
    ["unhideLead", { key: LEAD }],
    ["addNote", { key: LEAD, body: "Called the shop" }],
    ["setPitchStatus", { shop_id: uid(101), status: "declined" }],
    ["linkTrackerRowToShop", { kind: "inquiry", id: uid(501), slug: "shop-two" }],
    ["setInquiryStatus", { id: uid(501), status: "resolved" }],
    ["linkSubmissionToShop", { id: uid(302), slug: "shop-two" }],
  ]

  it("is covered here", () => {
    expect(all.map(([name]) => name).sort()).toEqual(Object.keys(actions).sort())
  })
  it.each(all)("%s sends a logged-out visitor to login and writes nothing", async (name, fields) => {
    admin.ok = false
    const before = structuredClone(memDb)
    await expect(actions[name](form(fields))).rejects.toThrow("REDIRECT /admin/login")
    expect(memDb).toEqual(before)
  })
  it.each(all)("%s refuses to write on a preview", async (name, fields) => {
    vi.stubEnv("VERCEL_ENV", "preview")
    const before = structuredClone(memDb)
    expect(await actions[name](form(fields))).toEqual({ error: "Saving is off on previews" })
    expect(memDb).toEqual(before)
  })
  it.each(all)("%s logs exactly one admin event and refreshes the tracker", async (name, fields) => {
    if (name === "unhideLead") memDb.cfd_leads[0].hidden_at = "2026-06-19T00:00:00Z"
    expect(await actions[name](form(fields))).toBeUndefined()
    expect(events()).toHaveLength(1)
    expect(events()[0].actor).toBe("admin")
    expect(revalidate).toHaveBeenCalledWith("/admin/tracker", "layout")
  })
  it.each(all)("%s rejects junk input without writing", async (name) => {
    const before = structuredClone(memDb)
    const junk = form({ key: "cfd:1", stage: "won", slug: "../x", shop_id: "1", id: "1", kind: "claim", status: "paid", body: "hi" })
    expect((await actions[name](junk))?.error).toBeTruthy()
    expect(memDb).toEqual(before)
  })
})

describe("setLeadStage", () => {
  it("rejects a stage that isn't on the list", async () => {
    expect(await actions.setLeadStage(form({ key: LEAD, stage: "cold" }))).toEqual({ error: "Choose a stage from the list." })
    expect(memDb.cfd_leads[0].status).toBe("new")
  })
  it("needs a valid reason to close, and clears it on reopening", async () => {
    expect((await actions.setLeadStage(form({ key: LEAD, stage: "closed" })))?.error).toMatch(/why/)
    await actions.setLeadStage(form({ key: LEAD, stage: "closed", closed_reason: "cold" }))
    expect(memDb.cfd_leads[0]).toMatchObject({ status: "closed", closed_reason: "cold" })
    await actions.setLeadStage(form({ key: LEAD, stage: "intro_sent" }))
    expect(memDb.cfd_leads[0]).toMatchObject({ status: "intro_sent", closed_reason: null })
  })
  it("changes nothing when the log can't be written first", async () => {
    memState.failTable = "cfd_crm_events"
    expect((await actions.setLeadStage(form({ key: LEAD, stage: "intro_sent" })))?.error).toMatch(/Nothing was changed/)
    expect(memDb.cfd_leads[0].status).toBe("new")
  })
  it("logs the new stage in the form the database trigger looks for", async () => {
    await actions.setLeadStage(form({ key: LEAD, stage: "intro_sent" }))
    expect(events()[0]).toMatchObject({
      event_type: "lead_stage_changed", cfd_lead_id: uid(1), from_value: "new", to_value: "intro_sent", actor: "admin",
    })
  })
  it("creates one linked record for a form-only request, and leaves the form alone", async () => {
    const before = structuredClone(memDb.fitting_requests)
    await actions.setLeadStage(form({ key: FORM_ONLY, stage: "fitting_booked" }))
    await actions.addNote(form({ key: FORM_ONLY, body: "Booked" }))
    expect(memDb.cfd_leads).toHaveLength(2)
    expect(memDb.cfd_leads[1]).toMatchObject({
      golfer_name: "Golfer B", golfer_email: "b@example.test", golfer_phone: "555-0100", shop_id: uid(101),
      received_at: "2026-06-19T13:00:00Z", source: "form", fitting_request_id: uid(52), status: "fitting_booked",
    })
    expect(events()[0]).toMatchObject({ from_value: "intro_sent", to_value: "fitting_booked" })
    expect(memDb.fitting_requests).toEqual(before)
  })
  it("uses the email record a form request already matches", async () => {
    await actions.setLeadStage(form({ key: `fr:${uid(51)}`, stage: "intro_sent" }))
    expect(memDb.cfd_leads).toHaveLength(1)
    expect(memDb.cfd_leads[0].status).toBe("intro_sent")
  })
})

describe("setLeadShop", () => {
  it("keeps the old shop as rerouted-from", async () => {
    await actions.setLeadShop(form({ key: LEAD, slug: "shop-two" }))
    expect(memDb.cfd_leads[0]).toMatchObject({
      shop_id: uid(102), shop_name: "Shop Two", rerouted_from_shop_id: uid(101), rerouted_from_shop_name: "Shop One",
    })
    expect(events()[0]).toMatchObject({ event_type: "lead_rerouted", from_value: uid(101), to_value: uid(102) })
  })
  it("refuses an inactive listing or the same shop", async () => {
    expect((await actions.setLeadShop(form({ key: LEAD, slug: "shop-gone" })))?.error).toMatch(/active/)
    expect((await actions.setLeadShop(form({ key: LEAD, slug: "shop-one" })))?.error).toMatch(/already/)
  })
})

describe("hiding", () => {
  it("marks a form-only test on the request itself, then shows it again", async () => {
    await actions.hideLead(form({ key: FORM_ONLY }))
    expect(memDb.cfd_leads).toHaveLength(1)
    expect(memDb.fitting_requests[1].crm_hidden_at).toBeTruthy()
    await actions.unhideLead(form({ key: FORM_ONLY }))
    expect(memDb.fitting_requests[1].crm_hidden_at).toBeNull()
  })
  it("clears the mark on both halves of a linked pair", async () => {
    memDb.cfd_leads[0].hidden_at = "2026-06-19T00:00:00Z"
    memDb.fitting_requests[0].crm_hidden_at = "2026-06-19T00:00:00Z"
    await actions.unhideLead(form({ key: LEAD }))
    expect(memDb.cfd_leads[0].hidden_at).toBeNull()
    expect(memDb.fitting_requests[0].crm_hidden_at).toBeNull()
  })
})

describe("addNote", () => {
  it("saves the note but never copies its text into the log", async () => {
    await actions.addNote(form({ shop_id: uid(101), body: "Owner prefers mornings" }))
    expect(memDb.cfd_crm_notes[0]).toMatchObject({ shop_id: uid(101), body: "Owner prefers mornings" })
    expect(JSON.stringify(events())).not.toContain("mornings")
  })
  it("rejects empty and oversized notes", async () => {
    expect((await actions.addNote(form({ key: LEAD, body: "   " })))?.error).toBeTruthy()
    expect((await actions.addNote(form({ key: LEAD, body: "x".repeat(4001) })))?.error).toMatch(/4,000/)
  })
})

describe("setPitchStatus", () => {
  it("creates the tracker row when it's missing, and never touches the listing", async () => {
    const before = structuredClone(memDb.shops)
    await actions.setPitchStatus(form({ shop_id: uid(102), status: "verified" }))
    expect(memDb.cfd_shop_verification[1]).toMatchObject({
      shop_id: uid(102), shop_name: "Shop Two (Sampletown, OH)", status: "verified", verified_at: "2026-06-01",
    })
    expect(memDb.shops).toEqual(before)
  })
  it("won't mark an unclaimed shop verified", async () => {
    expect((await actions.setPitchStatus(form({ shop_id: uid(101), status: "verified" })))?.error).toMatch(/claim/)
  })
  it("marks do not pitch without changing the status, then blocks pitching again", async () => {
    await actions.setPitchStatus(form({ shop_id: uid(101), status: "do_not_pitch" }))
    expect(memDb.cfd_shop_verification[0]).toMatchObject({ status: "pitched", do_not_pitch: true })
    memDb.cfd_shop_verification[0].status = "unknown"
    expect((await actions.setPitchStatus(form({ shop_id: uid(101), status: "pitched" })))?.error).toMatch(/said no/)
  })
})

describe("linkTrackerRowToShop", () => {
  it("won't move a row that already has a listing", async () => {
    await actions.linkTrackerRowToShop(form({ kind: "inquiry", id: uid(501), slug: "shop-two" }))
    expect(memDb.cfd_shop_inquiries[0].shop_id).toBe(uid(102))
    const again = await actions.linkTrackerRowToShop(form({ kind: "inquiry", id: uid(501), slug: "shop-one" }))
    expect(again?.error).toMatch(/already linked/)
  })
  it("won't give a listing a second verification row", async () => {
    memDb.cfd_shop_verification.push({ id: uid(602), shop_id: null, shop_name: "Shop 1", status: "unknown", do_not_pitch: false })
    const out = await actions.linkTrackerRowToShop(form({ kind: "verification", id: uid(602), slug: "shop-one" }))
    expect(out?.error).toMatch(/already has/)
    expect(memDb.cfd_shop_verification[1].shop_id).toBeNull()
  })
})

describe("setLeadShop contact", () => {
  it("points shop_contact at the new shop's contact email and logs the old contact", async () => {
    await actions.setLeadShop(form({ key: LEAD, slug: "shop-two" }))
    expect(memDb.cfd_leads[0].shop_contact).toBe("two-contact@example.test")
    expect(events()[0]).toMatchObject({
      event_type: "lead_rerouted", to_value: uid(102),
      summary: "Rerouted; previous shop contact: Shop One desk (one-desk@example.test)",
    })
  })
  it("prefers the owner email over the contact email", async () => {
    memDb.shops[2].contact_email = "nocontact-listing@example.test"
    memDb.shops[2].owner_email = "nocontact-owner@example.test"
    await actions.setLeadShop(form({ key: LEAD, slug: "shop-nocontact" }))
    expect(memDb.cfd_leads[0].shop_contact).toBe("nocontact-owner@example.test")
  })
  it("clears shop_contact when the new shop has no contact, and logs none", async () => {
    memDb.cfd_leads[0].shop_contact = null
    await actions.setLeadShop(form({ key: LEAD, slug: "shop-nocontact" }))
    expect(memDb.cfd_leads[0].shop_contact).toBeNull()
    expect(events()[0].summary).toBe("Rerouted; previous shop contact: none")
  })
})

describe("linkSubmissionToShop", () => {
  const sub = (id: string) => memDb.shop_submissions.find((r) => r.id === id)!
  it("links an approved, unlinked submission and logs one submission event", async () => {
    expect(await actions.linkSubmissionToShop(form({ id: uid(302), slug: "shop-two" }))).toBeUndefined()
    expect(sub(uid(302)).published_shop_id).toBe(uid(102))
    expect(sub(uid(302)).published_at).toBeTruthy()
    expect(events()).toHaveLength(1)
    expect(events()[0]).toMatchObject({ entity_type: "submission", entity_id: uid(302), shop_id: uid(102), event_type: "linked_to_listing", actor: "admin" })
  })
  it("refuses a submission that isn't approved, or is already linked", async () => {
    expect((await actions.linkSubmissionToShop(form({ id: uid(303), slug: "shop-two" })))?.error).toMatch(/approved/)
    expect((await actions.linkSubmissionToShop(form({ id: uid(304), slug: "shop-two" })))?.error).toMatch(/already/)
    expect(sub(uid(304)).published_shop_id).toBe(uid(101))
    expect(events()).toHaveLength(0)
  })
  it("refuses an inactive listing", async () => {
    expect((await actions.linkSubmissionToShop(form({ id: uid(302), slug: "shop-gone" })))?.error).toMatch(/active/)
    expect(sub(uid(302)).published_shop_id).toBeNull()
  })
})
