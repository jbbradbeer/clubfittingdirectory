import { describe, expect, it } from "vitest"
import {
  emailsEqual,
  hoursOld,
  isForwardOrSame,
  isOverdueNew,
  leadRfcMessageId,
  matchLead,
  normalizeMessageId,
  parseReplyInput,
  shopsEqual,
  statusAfterReply,
  type LeadMatchRow,
} from "@/lib/leads/replied"

const ago = (hours: number, now = new Date("2026-12-03T14:03:00Z")) =>
  new Date(now.getTime() - hours * 3_600_000).toISOString()

const lead = (o: Partial<LeadMatchRow> = {}): LeadMatchRow => ({
  id: "11111111-1111-1111-1111-111111111111",
  status: "new",
  visitor_email: "harold@example.com",
  shop_name: "Barton Creek",
  shop_slug: "barton-creek",
  created_at: ago(4),
  notify_message_id: "re_abc",
  notify_rfc_message_id: "<lead-11111111-1111-1111-1111-111111111111@mail.clubfittingdirectory.com>",
  gmail_thread_id: null,
  replied_at: null,
  ...o,
})

describe("statusAfterReply", () => {
  it("moves new to contacted, and never steps backward", () => {
    expect(statusAfterReply("new")).toEqual({ status: "contacted", changed: true })
    expect(statusAfterReply("contacted")).toEqual({ status: "contacted", changed: false })
    expect(statusAfterReply("booked")).toEqual({ status: "booked", changed: false })
    expect(statusAfterReply("closed")).toEqual({ status: "closed", changed: false })
    expect(isForwardOrSame("new", "contacted")).toBe(true)
    expect(isForwardOrSame("contacted", "new")).toBe(false)
    expect(isForwardOrSame("booked", "contacted")).toBe(false)
    expect(isForwardOrSame("closed", "closed")).toBe(true)
  })
})

describe("isOverdueNew", () => {
  const now = new Date("2026-12-03T14:03:00Z")
  it("flags a new lead after 24 hours, not before", () => {
    expect(isOverdueNew("new", ago(24, now), now)).toBe(true)
    expect(isOverdueNew("new", ago(23.9, now), now)).toBe(false)
    expect(isOverdueNew("contacted", ago(48, now), now)).toBe(false)
    expect(hoursOld(ago(36, now), now)).toBe(36)
  })
})

describe("normalizeMessageId / shopsEqual", () => {
  it("treats wrapped and bare Message-IDs as the same", () => {
    const id = leadRfcMessageId("11111111-1111-1111-1111-111111111111")
    expect(normalizeMessageId(id)).toBe(normalizeMessageId(id.slice(1, -1)))
  })
  it("matches a shop by slug or by name, ignoring case", () => {
    const row = lead()
    expect(shopsEqual(row, { shopSlug: "Barton-Creek" })).toBe(true)
    expect(shopsEqual(row, { shopName: "barton creek" })).toBe(true)
    expect(shopsEqual(row, { shopName: "Austin CC" })).toBe(false)
    expect(emailsEqual("Harold@Example.com", "harold@example.com")).toBe(true)
  })
})

describe("matchLead", () => {
  const harold = lead({ gmail_thread_id: "1a232bef9493419f" })
  const older = lead({
    id: "22222222-2222-2222-2222-222222222222",
    created_at: ago(48),
    notify_message_id: "re_old",
    notify_rfc_message_id: null,
    gmail_thread_id: null,
  })
  const contacted = lead({
    id: "33333333-3333-3333-3333-333333333333",
    status: "contacted",
    created_at: ago(1),
    notify_message_id: "re_done",
    gmail_thread_id: null,
  })
  const otherShop = lead({
    id: "44444444-4444-4444-4444-444444444444",
    shop_name: "Austin Country Club",
    shop_slug: "austin-country-club",
    notify_message_id: "re_other",
  })
  const booked = lead({
    id: "55555555-5555-5555-5555-555555555555",
    status: "booked",
    created_at: ago(0.5),
    notify_message_id: "re_booked",
  })
  const all = [harold, older, contacted, otherShop, booked]

  it("matches by lead id first", () => {
    expect(matchLead(all, { leadId: older.id, visitorEmail: harold.visitor_email, shopName: "Barton Creek" })?.id)
      .toBe(older.id)
  })
  it("matches by Gmail thread id", () => {
    expect(matchLead(all, { gmailThreadId: "1a232bef9493419f" })?.id).toBe(harold.id)
  })
  it("matches a Resend id or a wrapped RFC Message-ID", () => {
    expect(matchLead(all, { messageId: "re_abc" })?.id).toBe(harold.id)
    expect(matchLead(all, { messageId: harold.notify_rfc_message_id! })?.id).toBe(harold.id)
    expect(matchLead(all, { messageId: harold.notify_rfc_message_id!.slice(1, -1) })?.id).toBe(harold.id)
  })
  it("falls back to golfer email plus shop, preferring a new lead over a newer contacted one", () => {
    const hit = matchLead(all, { visitorEmail: "HAROLD@example.com", shopName: "Barton Creek" })
    expect(hit?.id).toBe(harold.id)
  })
  it("picks the newest new lead when two are still open for the same golfer and shop", () => {
    const hit = matchLead([older, harold], { visitorEmail: "harold@example.com", shopSlug: "barton-creek" })
    expect(hit?.id).toBe(harold.id)
  })
  it("does not match a different shop, or a booked lead, on the email fallback", () => {
    expect(matchLead(all, { visitorEmail: "harold@example.com", shopName: "Austin Country Club" })?.id)
      .toBe(otherShop.id)
    expect(matchLead([booked], { visitorEmail: "harold@example.com", shopName: "Barton Creek" })).toBeNull()
  })
  it("returns nothing when there is not enough to go on", () => {
    expect(matchLead(all, { visitorEmail: "harold@example.com" })).toBeNull()
    expect(matchLead(all, { shopName: "Barton Creek" })).toBeNull()
  })
})

describe("parseReplyInput", () => {
  it("accepts the email-agent payload and rejects an empty body", () => {
    const parsed = parseReplyInput({
      visitor_email: " harold@example.com ",
      shop_name: "Barton Creek",
      gmail_thread_id: "1a232bef9493419f",
    })
    expect(parsed).toMatchObject({
      input: {
        visitorEmail: "harold@example.com",
        shopName: "Barton Creek",
        gmailThreadId: "1a232bef9493419f",
      },
    })
    expect("error" in parseReplyInput({})).toBe(true)
    expect("error" in parseReplyInput({ visitor_email: "not-an-email", shop_name: "X" })).toBe(true)
    expect("error" in parseReplyInput({ lead_id: "not-a-uuid" })).toBe(true)
  })
})
