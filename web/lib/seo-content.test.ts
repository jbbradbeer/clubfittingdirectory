import { describe, expect, it } from "vitest"
import { getGuideBySlug } from "@/lib/guides"
import {
  cityIntro, listingFactRows, listingFaqs, listingGuideSlugs, listingSummary, ownerConfirmedSentence,
  placeFaqs, stateIntro, type CollectionShop,
} from "@/lib/seo-content"
import { buildBreadcrumbSchema, buildLocalBusinessSchema } from "@/lib/structured-data"
import type { Shop } from "@/types/shop"

/** A row with every optional field empty. */
const bare = {
  id: "1", slug: "tee-time-austin-tx", name: "Tee Time", city: "Austin", state: "Texas", state_code: "TX",
  shop_type: null, ownership_type: null, street: null, postal_code: null, phone: null, website: null,
  latitude: null, longitude: null, location_link: null, rating: null, reviews: null,
  offers_fitting: false, fitting_environment: null, public_fitting: false, services_array: [],
  launch_monitors: [], brands_fitted: null, credentials: null, bay_count: null, mobile_fitting: null,
  in_house_build: null, year_established: null, fitting_price_min: null, fitting_price_max: null,
  working_hours: null, claimed_at: null,
} as unknown as Shop

const full = {
  ...bare,
  shop_type: "Clubfitter", ownership_type: "independent", offers_fitting: true, fitting_environment: "Indoor",
  fitting_price_min: 150, fitting_price_max: 400, brands_fitted: ["PING", "Titleist", "Callaway"],
  launch_monitors: ["TrackMan"], bay_count: 2, in_house_build: true, mobile_fitting: true,
  credentials: ["PGA Professional"], year_established: 2009, rating: 4.9, reviews: 120, claimed_at: "2026-09-01",
  street: "1 Main St", postal_code: "78701", latitude: 30.27, longitude: -97.74,
} as Shop

describe("listingSummary", () => {
  it("states every stored fact", () => {
    expect(listingSummary(full)).toBe(
      "Tee Time is an independent fitter in Austin, Texas. " +
        "It offers indoor club fitting, with published fitting prices from $150 to $400. " +
        "Brands fitted: PING, Titleist and Callaway. Launch monitors on record: TrackMan. " +
        "It has 2 fitting bays. Clubs are built in-house. Mobile fitting is available. " +
        "Credentials on record: PGA Professional. The shop was established in 2009. " +
        "It is rated 4.9/5 on Google across 120 reviews. " +
        "The listing is claimed and verified by the shop's owner.",
    )
  })

  it("says only where the shop is when nothing else is known", () => {
    expect(listingSummary(bare)).toBe("Tee Time is in Austin, Texas.")
  })

  it.each<[string, Partial<Shop>, RegExp]>([
    ["price", { fitting_price_min: null, fitting_price_max: null }, /price|\$/],
    ["environment", { fitting_environment: null }, /indoor/],
    ["brands", { brands_fitted: null }, /Brands/],
    ["launch monitors", { launch_monitors: [] }, /monitor/],
    ["bays", { bay_count: null }, /\bbays?\b/],
    ["in-house build", { in_house_build: null }, /in-house/],
    ["mobile fitting", { mobile_fitting: null }, /Mobile/],
    ["credentials", { credentials: null }, /Credentials/],
    ["year", { year_established: null }, /established/],
    ["rating", { rating: null }, /rated/],
    ["review count", { reviews: null }, /review/],
    ["claim", { claimed_at: null }, /owner/],
  ])("drops the %s wording when the field is empty", (_, change, wording) => {
    expect(listingSummary(full)).toMatch(wording)
    expect(listingSummary({ ...full, ...change })).not.toMatch(wording)
  })

  it('treats an "Unknown" environment as no environment', () => {
    const shop = { ...full, fitting_environment: "Unknown" }
    expect(listingSummary(shop)).not.toMatch(/unknown/i)
    expect(JSON.stringify([listingFaqs(shop), listingFactRows(shop)])).not.toMatch(/unknown/i)
  })

  it("never turns a launch monitor into a claim that the shop fits clubs", () => {
    const simulator = { ...bare, shop_type: "Simulator", launch_monitors: ["TrackMan"], street: "1 Main St" }
    expect(listingSummary(simulator)).toBe(
      "Tee Time is a golf simulator venue in Austin, Texas. Launch monitors on record: TrackMan.",
    )
    expect(listingFaqs(simulator).map((f) => f.question).join()).not.toMatch(/offer golf club fitting/)
  })
})

it("fact rows lead with the price and disappear when empty", () => {
  expect(listingFactRows(full).map((r) => r.label)).toEqual([
    "Fitting price", "Club fitting", "Fitting environment", "Brands fitted", "Launch monitors",
    "Credentials", "Fitting bays", "Mobile fitting", "Club building", "Established",
  ])
  expect(listingFactRows(bare)).toEqual([])
})

it("names what the owner confirmed, once each, and stays silent otherwise", () => {
  expect(ownerConfirmedSentence(["phone", "brands_fitted", "fitting_price_min", "fitting_price_max", "rating"])).toBe(
    "Confirmed by the shop's owner: fitting price, brands fitted and phone.",
  )
  expect(ownerConfirmedSentence([])).toBeNull()
  expect(ownerConfirmedSentence(["rating"])).toBeNull()
})

describe("listingGuideSlugs", () => {
  it.each<[string, Partial<Shop>, string]>([
    ["many brands", { brands_fitted: ["PING", "Titleist"] }, "how-to-choose-a-club-fitter"],
    ["one brand", { brands_fitted: ["PING"] }, "ping-fitting"],
    ["one brand without a guide", { brands_fitted: ["Miura"] }, "how-to-choose-a-club-fitter"],
    ["no brands", { brands_fitted: null }, "how-to-choose-a-club-fitter"],
    ["a national chain", { brands_fitted: null, ownership_type: "national_chain" }, "club-champion-vs-independent-fitter"],
  ])("%s", (_, change, second) => {
    const slugs = listingGuideSlugs({ ...full, ...change })
    expect(slugs).toEqual(["golf-club-fitting-cost", second])
    for (const slug of slugs) expect(getGuideBySlug(slug), slug).toBeDefined()
  })
})

/* ── City and state pages ── */
const shop = (name: string, change: Partial<CollectionShop> = {}): CollectionShop => ({
  name, rating: null, offers_fitting: true, ...change,
})
const austin = [
  shop("Alpha Golf", { fitting_price_min: 75, fitting_price_max: 200, brands_fitted: ["PING", "Titleist"], launch_monitors: ["TrackMan"], rating: 5, claimed_at: "2026-09-01", ownership_type: "independent" }),
  shop("Bravo Golf", { fitting_price_min: 150, brands_fitted: ["Ping"], launch_monitors: ["TrackMan", "GCQuad"], rating: 5, services_array: ["Club Repair"] }),
  shop("Charlie Golf", { fitting_price_min: 100, fitting_price_max: 400, rating: 4.5 }),
  shop("Delta Golf", { offers_fitting: false }),
]

describe("cityIntro", () => {
  it("adds up the page's own shops", () => {
    expect(cityIntro("Austin", "Texas", austin)).toBe(
      "3 of the 4 golf shops listed in Austin, Texas offer club fitting. " +
        "3 of the 4 shops publish a fitting price. Prices run from $75 to $400, with a median starting price of $100. " +
        "The brands fitted at the most shops are PING (2 shops) and Titleist (1). " +
        "Launch monitors on record: TrackMan (2 shops) and GCQuad (1). " +
        "1 of the 4 listings is claimed and verified by the shop's owner. " +
        "1 of the 4 shops is independently owned. 1 of the 4 shops offers club repair.",
    )
  })
  it("averages the middle two prices when the count is even", () => {
    expect(cityIntro("Austin", "Texas", austin.slice(0, 2))).toContain("median starting price of $113")
  })
  it("leaves out everything it has no data for", () => {
    const plain = [shop("A", { offers_fitting: false }), shop("B", { offers_fitting: null })]
    expect(cityIntro("Waco", "Texas", plain)).toBe("2 golf shops are listed in Waco, Texas.")
    expect(placeFaqs("Waco", plain)).toEqual([])
  })
  it("names a lone shop instead of counting it", () => {
    expect(cityIntro("Waco", "Texas", [shop("A", { fitting_price_min: 80 })])).toBe(
      "A is the one golf shop listed in Waco, Texas, and it offers club fitting. A publishes fitting prices starting at $80.",
    )
    expect(placeFaqs("Waco", [shop("A", { fitting_price_min: 80 })])).toEqual([])
  })
  it("states share the same facts", () => {
    expect(stateIntro("Texas", austin, 3)).toMatch(
      /^3 of the 4 golf shops listed across 3 cities in Texas offer club fitting\. 3 of the 4 shops publish/,
    )
  })
})

describe("placeFaqs", () => {
  const answers = Object.fromEntries(placeFaqs("Austin", austin).map((f) => [f.question, f.answer]))
  it("answers from the page's shops", () => {
    expect(answers["Where can I get fitted for golf clubs in Austin?"]).toBe(
      "3 of the 4 shops listed in Austin offer club fitting: Alpha Golf, Bravo Golf and Charlie Golf.",
    )
    expect(answers["How much does a golf club fitting cost in Austin?"]).toMatch(/The lowest starting price, \$75, is at Alpha Golf\.$/)
    expect(answers["How many Austin listings are verified by the shop's owner?"]).toBe("1 of the 4 shops: Alpha Golf.")
  })
  it("reports a tie for the top rating as a tie", () => {
    expect(answers["Who is the highest-rated club fitter in Austin?"]).toBe(
      "2 fitters listed in Austin share the highest Google rating, 5/5: Alpha Golf and Bravo Golf.",
    )
  })
  it("drops a question when no shop has the data", () => {
    const unpriced = austin.map((s) => ({ ...s, fitting_price_min: null, fitting_price_max: null }))
    expect(JSON.stringify(placeFaqs("Austin", unpriced))).not.toMatch(/cost|\$/)
  })
})

/* ── JSON-LD ── */
describe("listing structured data", () => {
  const hours = Object.fromEntries(
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((d) => [d, "9 AM–5:30 PM"]),
  )
  it("types the shop and carries price, hours and position", () => {
    const schema = buildLocalBusinessSchema({ ...full, working_hours: { ...hours, Sunday: "Closed" } })
    expect(schema["@type"]).toEqual(["LocalBusiness", "SportsActivityLocation"])
    expect(schema.priceRange).toBe("$150–$400")
    expect(schema.geo).toMatchObject({ latitude: 30.27, longitude: -97.74 })
    expect(schema.openingHoursSpecification).toHaveLength(5)
    expect(schema.openingHoursSpecification).toContainEqual({
      "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "09:00", closes: "17:30",
    })
  })
  it("omits what isn't known", () => {
    const schema = buildLocalBusinessSchema(bare)
    for (const key of ["priceRange", "geo", "openingHoursSpecification", "aggregateRating"]) {
      expect(schema).not.toHaveProperty(key)
    }
  })
  it("never carries private contact fields", () => {
    const leaky = { ...full, owner_email: "x@private.test", contact_email: "x@private.test", featured_payer_email: "x@private.test" }
    expect(JSON.stringify([buildLocalBusinessSchema(leaky), listingSummary(leaky), listingFaqs(leaky)])).not.toContain("private.test")
  })
  it("has a four-level breadcrumb", () => {
    const { itemListElement } = buildBreadcrumbSchema(full) as { itemListElement: { item: string }[] }
    expect(itemListElement.map((i) => i.item.replace("https://clubfittingdirectory.com", ""))).toEqual([
      "", "/state/tx", "/city/austin-tx", "/listing/tee-time-austin-tx",
    ])
  })
})
