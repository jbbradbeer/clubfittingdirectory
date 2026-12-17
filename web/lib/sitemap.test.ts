import { describe, expect, it, vi } from "vitest"
import { SITE_URL } from "@/lib/constants"
import { getAllGuides } from "@/lib/guides"
import {
  categoryIndexing, cityIndexing, countCore, guideIndexing, isCoreListing, listingIndexing,
  robotsForIndexing, stateIndexing, type Indexing,
} from "@/lib/index-policy"
import { SHOP_TYPES } from "@/lib/shop-types"
import { buildSitemap } from "@/lib/sitemap"
import { tallyCities, tallyTypes } from "@/lib/supabase/queries/shared"

/* ── Fixture: every shape the index rules distinguish ── */
const { SHOPS } = vi.hoisted(() => {
  const core = {
    offers_fitting: true, street: "1 Main St", website: "https://a.com", phone: null,
    services_array: ["Club Fitting", "Club Repair", "Golf Lessons"],
    fitting_price_min: 100, brands_fitted: ["PING"], launch_monitors: [], credentials: null,
    claimed_at: null, shop_type: "Clubfitter",
  }
  const weak = { ...core, street: null, shop_type: "Retailer" }
  const at = (slug: string, city: string, state_code: string, latitude: number | null, longitude: number | null) =>
    ({ slug, city, state_code, latitude, longitude, updated_at: `2026-10-0${1 + (slug.length % 9)}T12:00:00Z` })
  return {
    SHOPS: [
      // Texas: 5 core shops (a core state). Austin is core; Dallas has two
      // shops but one core; Waco is one core shop with no neighbours listed.
      { ...core, ...at("austin-1", "Austin", "TX", 30.27, -97.74) },
      { ...core, ...at("austin-22", "Austin", "TX", 30.28, -97.75) },
      { ...core, ...at("austin-333", "Austin", "TX", null, null) },
      { ...core, ...at("dallas-1", "Dallas", "TX", 32.78, -96.8) },
      { ...weak, ...at("dallas-weak", "Dallas", "TX", 32.79, -96.81) },
      { ...core, ...at("waco-1", "Waco", "TX", null, null) },
      // One weak shop near Austin's three: indexable for Bing, not for Google.
      { ...weak, ...at("round-rock-weak", "Round Rock", "TX", 30.51, -97.68) },
      // Ohio: 4 core shops, one below the state bar, all in one core city.
      ...["a", "bb", "ccc", "dddd"].map((n) => ({ ...core, ...at(`columbus-${n}`, "Columbus", "OH", 39.96, -83) })),
      // Alone in Alaska: noindexed for every engine.
      { ...weak, ...at("anchorage-weak", "Anchorage", "AK", 61.2, -149.9) },
      // Weak on paper, but claimed by its owner.
      { ...weak, claimed_at: "2026-09-01", ...at("boise-claimed", "Boise", "ID", 43.6, -116.2) },
    ],
  }
})

vi.mock("@/lib/supabase/queries/shops", () => ({
  getAllShopSlugs: async () => SHOPS.map(({ slug, updated_at }) => ({ slug, updated_at })),
  getAllStateCodes: async () => [...new Set(SHOPS.map((s) => s.state_code))],
  getAllCitySlugs: async () => tallyCities(SHOPS),
  getShopTypeCounts: async () => tallyTypes(SHOPS),
  getCoreCounts: async () => countCore(SHOPS),
}))

/* What each page would decide about itself, through the helpers it uses. */
const counts = countCore(SHOPS)
const cities = new Map(tallyCities(SHOPS).map((c) => [c.citySlug, c]))
const types = tallyTypes(SHOPS)

function pageIndexing(path: string): Indexing | null {
  const [, section, slug] = path.split("/")
  switch (section) {
    case "listing": return listingIndexing(isCoreListing(SHOPS.find((s) => s.slug === slug)!))
    case "city": return cityIndexing(cities.get(slug)!.indexable, counts.cities.get(slug) ?? 0)
    case "state": return stateIndexing(counts.states.get(slug.toUpperCase()) ?? 0)
    case "category": return categoryIndexing(types[SHOP_TYPES.find((t) => t.slug === slug)!.dbType] ?? 0)
    case "guides": return slug ? guideIndexing(slug) : null
    default: return null // static page, no robots rule
  }
}

const paths = async (coreOnly: boolean) =>
  (await buildSitemap(coreOnly)).map((e) => e.url.slice(SITE_URL.length))

describe("sitemap.xml (core)", () => {
  it("lists no page that would render a noindex", async () => {
    for (const path of await paths(true)) {
      const page = pageIndexing(path)
      if (page) expect(robotsForIndexing(page, true), path).toEqual({})
    }
  })

  it("lists every core listing, city, state and guide, and nothing else of those kinds", async () => {
    const listed = await paths(true)
    const under = (prefix: string) => listed.filter((p) => p.startsWith(prefix)).sort()
    expect(under("/listing/")).toEqual(
      SHOPS.filter(isCoreListing).map((s) => `/listing/${s.slug}`).sort(),
    )
    expect(under("/listing/")).toContain("/listing/boise-claimed")
    expect(under("/listing/")).not.toContain("/listing/dallas-weak")
    expect(under("/city/")).toEqual(["/city/austin-tx", "/city/columbus-oh"])
    expect(under("/state/")).toEqual(["/state/tx"])
    expect(under("/category/")).toEqual(["/category/club-fitters", "/category/golf-retailers"])
    expect(under("/guides/")).toEqual(
      getAllGuides().filter((g) => guideIndexing(g.slug).google).map((g) => `/guides/${g.slug}`).sort(),
    )
  })

  it("dates listings from updated_at and guides from their content date", async () => {
    const entries = new Map((await buildSitemap(true)).map((e) => [e.url, e.lastModified]))
    for (const shop of SHOPS.filter(isCoreListing)) {
      expect(entries.get(`${SITE_URL}/listing/${shop.slug}`), shop.slug).toEqual(new Date(shop.updated_at))
    }
    const guide = getAllGuides().find((g) => guideIndexing(g.slug).google)!
    expect(entries.get(`${SITE_URL}/guides/${guide.slug}`)).toEqual(new Date(guide.dateModified))
  })
})

describe("sitemap-all.xml", () => {
  it("is a superset of the core sitemap and skips only pages hidden from everyone", async () => {
    const all = await paths(false)
    expect(all).toEqual(expect.arrayContaining(await paths(true)))
    expect(all).toEqual(expect.arrayContaining([
      "/listing/dallas-weak", "/city/dallas-tx", "/city/round-rock-tx", "/state/oh",
    ]))
    expect(all).not.toContain("/city/anchorage-ak")
    for (const path of all) {
      const page = pageIndexing(path)
      if (page) expect(page.all, path).toBe(true)
    }
  })
})

/* Every page sets alternates.canonical to `${SITE_URL}/<path>`: absolute,
   lower-case, no query, fragment or trailing slash. */
it.each([true, false])("every URL is in canonical form and listed once (coreOnly=%s)", async (coreOnly) => {
  const urls = (await buildSitemap(coreOnly)).map((e) => e.url)
  expect(new Set(urls).size).toBe(urls.length)
  for (const url of urls) {
    expect(url === SITE_URL || /^\/[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(url.slice(SITE_URL.length)), url).toBe(true)
    expect(url.startsWith(SITE_URL), url).toBe(true)
  }
})
