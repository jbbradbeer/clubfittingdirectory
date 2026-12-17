import { Children, isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { memClient, resetMemDb } from "@/lib/test/memory-supabase"
import { claim, event, inquiry, lead, note, request, shop, submission, uid, update, verification } from "@/lib/test/crm-fixtures"

/* Renders every Tracker page from made-up rows: proves the pages hold together,
   stay shut to logged-out visitors, and keep golfer details out of the props of
   client components (props are sent to the browser as data). */

const { admin } = vi.hoisted(() => ({ admin: { ok: true } }))
vi.mock("@/lib/admin-auth", () => ({ isAdmin: async () => admin.ok }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => withReturns(memClient()) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) },
  notFound: () => { throw new Error("NOT FOUND") },
  useRouter: () => ({ refresh: () => {}, replace: () => {} }),
  usePathname: () => "/admin/tracker",
  useSearchParams: () => new URLSearchParams(),
}))

/* The loader ends its queries with .returns<T>(), a type-only step. */
function withReturns(client: ReturnType<typeof memClient>) {
  return {
    from: (table: string) => {
      const q = client.from(table) as Record<string, unknown>
      q.returns = () => q
      return q
    },
  }
}

import { ActionButton } from "@/components/admin/ActionButton"
import { FilterBar } from "@/components/admin/FilterBar"
import { Pagination } from "@/components/admin/Pagination"
import { CrmForm, ShopPickForm } from "@/components/admin/tracker/CrmForms"
import TrackerPage, { metadata as trackerMeta } from "@/app/admin/(dashboard)/tracker/page"
import GolferPage, { metadata as golferMeta } from "@/app/admin/(dashboard)/tracker/golfers/[key]/page"
import ShopPage, { metadata as shopMeta } from "@/app/admin/(dashboard)/tracker/shops/[shopId]/page"
import UnlinkedPage, { metadata as unlinkedMeta } from "@/app/admin/(dashboard)/tracker/shops/unlinked/[kind]/[id]/page"

const CLIENT = new Set<unknown>([ActionButton, FilterBar, Pagination, CrmForm, ShopPickForm])
const clientProps: string[] = []

/* Runs async Server Components so the static renderer can handle the rest,
   recording what each client component is handed along the way. */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!isValidElement(node)) return node
  const el = node as ReactElement<{ children?: ReactNode }>
  if (CLIENT.has(el.type)) {
    const { children: _children, ...props } = el.props
    void _children
    clientProps.push(JSON.stringify(props))
    return el
  }
  if (typeof el.type === "function") {
    return resolve(await (el.type as (p: unknown) => ReactNode | Promise<ReactNode>)(el.props))
  }
  if (el.props.children === undefined) return el
  const children = await Promise.all(Children.toArray(el.props.children).map(resolve))
  return { ...el, props: { ...el.props, children } } as ReactElement
}
const html = async (page: Promise<ReactNode>) => renderToStaticMarkup((await resolve(await page)) as ReactElement)

const view = (query: Record<string, string> = {}) => TrackerPage({ searchParams: Promise.resolve(query) })
const golfer = (key: string) => GolferPage({ params: Promise.resolve({ key: encodeURIComponent(key) }) })
const shopPage = (shopId: string) => ShopPage({ params: Promise.resolve({ shopId }) })
const unlinked = (kind: string, id: string) => UnlinkedPage({ params: Promise.resolve({ kind, id }) })

const pages: [string, () => Promise<ReactNode>][] = [
  ["overview", () => view()],
  ["golfers", () => view({ view: "golfers" })],
  ["shops", () => view({ view: "shops" })],
  ["seo", () => view({ view: "seo" })],
  ["golfer detail", () => golfer(`cfd:${uid(1)}`)],
  ["shop detail", () => shopPage(uid(101))],
  ["unlinked inquiry", () => unlinked("inquiry", uid(502))],
  ["unlinked verification", () => unlinked("verification", uid(602))],
]

beforeEach(() => {
  admin.ok = true
  clientProps.length = 0
  vi.stubEnv("VERCEL_ENV", "preview")
  resetMemDb({
    cfd_leads: [{ ...lead({ golfer_phone: "555-0100", fitting_request_id: uid(51) }), gmail_thread_ids: ["thread-secret"] }],
    fitting_requests: [
      { ...request() },
      { ...request({ id: uid(52), visitor_name: "Golfer Hidden", visitor_email: "t@example.test", shop_name: "TEST shop" }) },
    ],
    shops: [{ ...shop({ claimed_at: "2026-06-02T12:00:00Z", free_request_used_at: "2026-06-18T13:00:00Z" }) }],
    shop_claims: [{ ...claim({ review_status: "approved" }) }],
    shop_submissions: [{ ...submission() }],
    listing_update_requests: [{ ...update() }],
    cfd_shop_inquiries: [{ ...inquiry() }, { ...inquiry({ id: uid(502), shop_id: null, shop_name: "Shop Unlinked" }) }],
    cfd_shop_verification: [{ ...verification() }, { ...verification({ id: uid(602), shop_id: null, shop_name: "Shop Loose" }) }],
    cfd_crm_events: [{ ...event({ cfd_lead_id: uid(1), event_type: "lead_stage_changed", from_value: "new", to_value: "intro_sent" }) }],
    cfd_crm_notes: [{ ...note({ shop_id: uid(101), body: "Prefers mornings" }) }],
    cfd_traffic_snapshots: [{
      id: "s1", captured_on: "2026-06-01", source: "gsc", scope: "monthly", period_start: "2026-05-01", period_end: "2026-05-31",
      clicks: 321, impressions: 9000, avg_position: 12, pageviews: null, visitors: null, notes: null,
    }],
    cfd_rankings: [{ id: "r1", checked_on: "2026-06-01", keyword: "club fitting", position: 8, source: "gsc_28d", search_volume: 100, notes: null }],
  })
})
afterEach(() => vi.unstubAllEnvs())

describe("tracker pages", () => {
  it.each(pages)("%s sends logged-out visitors to login", async (_name, page) => {
    admin.ok = false
    await expect(page()).rejects.toThrow("REDIRECT /admin/login")
  })
  it.each(pages)("%s renders, with every save control off on a preview", async (name, page) => {
    const out = await html(page())
    const hasForms = /detail|unlinked/.test(name)
    expect(clientProps.some((p) => p.includes('"fields"'))).toBe(hasForms)
    expect(out.includes("Saving is off on previews")).toBe(hasForms)
    expect(out).not.toContain("could not load")
    expect(out).not.toContain("thread-secret")
    for (const props of clientProps) {
      expect(props).not.toMatch(/Golfer A|example\.test|555-0100/)
      if (props.includes('"fields"')) expect(props).toContain("Saving is off on previews")
    }
  })
  it("are never indexed", () => {
    for (const meta of [trackerMeta, golferMeta, shopMeta, unlinkedMeta]) {
      expect(meta.robots).toEqual({ index: false, follow: false })
    }
  })
  it("turns the save controls on in production", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    expect(await html(golfer(`cfd:${uid(1)}`))).not.toContain("Saving is off")
  })
})

describe("what each page shows", () => {
  it("golfers: hides tests until asked", async () => {
    const out = await html(view({ view: "golfers" }))
    expect(out).toContain("Golfer A")
    expect(out).not.toContain("Golfer Hidden")
    expect(await html(view({ view: "golfers", hidden: "1" }))).toContain("Golfer Hidden")
  })
  it("golfer detail: contact details, thread count and timeline", async () => {
    const out = await html(golfer(`cfd:${uid(1)}`))
    for (const text of ["555-0100", "1 email thread in Gmail", "Stage: New to Intro sent"]) expect(out).toContain(text)
  })
  it("golfer detail: an old form link moves to the CRM record", async () => {
    await expect(golfer(`fr:${uid(51)}`)).rejects.toThrow(`REDIRECT /admin/tracker/golfers/cfd%3A${uid(1)}`)
    await expect(golfer("nonsense")).rejects.toThrow("NOT FOUND")
  })
  it("shops: lists the shop, loose rows and new submissions", async () => {
    const out = await html(view({ view: "shops" }))
    for (const text of ["Shop One", "Verified (claimed)", "Shop Unlinked", "Shop Loose", "Shop Nine"]) expect(out).toContain(text)
  })
  it("shop detail: notes and claims", async () => {
    const out = await html(shopPage(uid(101)))
    for (const text of ["Prefers mornings", "Claim by Owner A", "owner@example.test"]) expect(out).toContain(text)
  })
  it("overview: shows the stored Google figure and no golfer names", async () => {
    const out = await html(view())
    expect(out).toContain("321")
    expect(out).not.toContain("Golfer A")
  })
  it("seo: keeps the goal chart, snapshots and rankings", async () => {
    const out = await html(view({ view: "seo" }))
    for (const text of ["Organic search clicks vs goal", "Traffic snapshots", "Search rankings", "club fitting"]) expect(out).toContain(text)
  })
})
