import { describe, expect, it } from "vitest"
import { listingSetChanged, listingSetDataChanged, mapNeedsRefresh, pathsForShop } from "./revalidate-paths"

const shop = {
  slug: "pete-s-golf-austin",
  state_code: "TX",
  city: "Austin",
  shop_type: "Clubfitter",
  services: "Custom fitting, club repair, regripping",
  latitude: 30.2,
  longitude: -97.7,
  name: "Pete's Golf",
}

describe("pathsForShop", () => {
  it("lists the listing, state, city and category pages", () => {
    const paths = pathsForShop(shop)
    expect(paths).toContain("/listing/pete-s-golf-austin")
    expect(paths).toContain("/state/tx")
    expect(paths).toContain("/city/austin-tx")
    expect(paths).toContain("/category/club-fitters")
  })
  it("matches /repair services case-insensitively (the page query uses ilike)", () => {
    expect(pathsForShop({ ...shop, services: "club repair" })).toContain("/repair")
    expect(pathsForShop({ ...shop, services: "CLUB REPAIR" })).toContain("/repair")
    expect(pathsForShop({ ...shop, services: "Lessons only" })).not.toContain("/repair")
  })
  it("survives a row with nothing identifiable", () => {
    expect(pathsForShop({})).toEqual([])
  })
})

describe("mapNeedsRefresh", () => {
  it("always refreshes on insert/delete", () => {
    expect(mapNeedsRefresh("INSERT", shop, null)).toBe(true)
    expect(mapNeedsRefresh("DELETE", null, shop)).toBe(true)
  })
  it("refreshes an update only when the pin or label moved", () => {
    expect(mapNeedsRefresh("UPDATE", shop, { ...shop, services: "other" })).toBe(false)
    expect(mapNeedsRefresh("UPDATE", shop, { ...shop, latitude: 31 })).toBe(true)
    expect(mapNeedsRefresh("UPDATE", shop, { ...shop, name: "Old name" })).toBe(true)
  })
})

describe("listingSetChanged", () => {
  const row = { slug: "a", status: "active", name: "A" }
  it("is true when a listing appears, disappears, is hidden, or is renamed", () => {
    expect(listingSetChanged("INSERT", row, null)).toBe(true)
    expect(listingSetChanged("DELETE", null, row)).toBe(true)
    expect(listingSetChanged("UPDATE", { ...row, status: "inactive" }, row)).toBe(true)
    expect(listingSetChanged("UPDATE", { ...row, slug: "b" }, row)).toBe(true)
  })
  it("is false for a plain content edit, so ISR writes stay low", () => {
    expect(listingSetChanged("UPDATE", { ...row, name: "B" }, row)).toBe(false)
  })
  it("hiding a listing also refreshes the map", () => {
    expect(mapNeedsRefresh("UPDATE", { ...row, status: "inactive" }, row)).toBe(true)
  })
})

describe("listingSetDataChanged", () => {
  const core = {
    slug: "a", status: "active", name: "A", city: "Austin", state_code: "TX",
    offers_fitting: true, street: "1 Main St", website: "https://a.com", phone: null,
    services_array: ["Club Fitting", "Club Repair", "Golf Lessons"],
    fitting_price_min: 100, brands_fitted: ["PING"], launch_monitors: [], credentials: null, claimed_at: null,
    latitude: 30.2, longitude: -97.7,
  }
  it("is true whenever the listing set itself changes", () => {
    expect(listingSetDataChanged("INSERT", core, null)).toBe(true)
    expect(listingSetDataChanged("DELETE", null, core)).toBe(true)
    expect(listingSetDataChanged("UPDATE", { ...core, status: "inactive" }, core)).toBe(true)
  })
  it.each([
    ["price removed (drops out of core)", { fitting_price_min: null }],
    ["claimed", { claimed_at: "2026-12-16" }],
    ["street removed", { street: null }],
    ["a brand added", { brands_fitted: ["PING", "Titleist"] }],
    ["moved city", { city: "Dallas" }],
    ["geocoded", { latitude: 31 }],
  ])("is true when %s", (_, change) => {
    expect(listingSetDataChanged("UPDATE", { ...core, ...change }, core)).toBe(true)
  })
  it("is false for edits the core rule never reads, including equal arrays", () => {
    const edited = { ...core, name: "B", rating: 4.9, brands_fitted: ["PING"] }
    expect(listingSetDataChanged("UPDATE", edited, core)).toBe(false)
  })
  it("treats a missing column and null as the same value", () => {
    const withoutCredentials = { ...core, credentials: undefined }
    expect(listingSetDataChanged("UPDATE", withoutCredentials, core)).toBe(false)
  })
  it("assumes a change when the old row is missing", () => {
    expect(listingSetDataChanged("UPDATE", core, null)).toBe(true)
  })
})
