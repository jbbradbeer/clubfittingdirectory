import type { FaqItem } from "@/components/seo/FaqSection"
import type { Shop } from "@/types/shop"
import { isVerified } from "@/lib/badges"
import { ownershipLabel, formatFittingPrice } from "@/lib/fitter-classification"

/**
 * Generates location/category-specific intro copy and FAQs for collection pages.
 * Interpolating the place/category name keeps each page's text unique (avoiding
 * the "thin / duplicate content" risk of hundreds of near-identical pages) while
 * staying genuinely useful and accurate.
 */

/* ── Year stamp for comparison titles ("… for 2026") ──
   There is deliberately no "Updated <month>" label: it was derived from the
   build date, so it claimed a fresh update whenever the site was redeployed. */
export const DIRECTORY_YEAR = new Date().getFullYear()

/* ── Data-driven intro paragraphs ──
   Composed from each page's REAL shop data (launch monitor brands, published
   prices, ownership) so every one of the ~1,100 city pages reads differently.
   A clause only renders when the underlying data exists — no invented claims,
   and data-poor pages just get a shorter honest paragraph. */

/* ── Display-name expansion ──
   The database stores some city names abbreviated ("Mt Pleasant"), but
   searchers overwhelmingly type the full form ("Mount Pleasant") — GSC shows
   the full-name variants earning the most impressions. Expanding for display
   (titles, H1s, copy) matches the query language without touching slugs or
   canonical URLs. "Mt" always expands to "Mount" for US place names; "St" is
   deliberately left alone ("St. Louis" is the official form). */
export function expandCityName(city: string): string {
  return city.replace(/^Mt\.? /, "Mount ")
}

/** How many shops list each value, most common first. Spellings that differ only
    in case ("PING" / "Ping") count as one. */
function tally(shops: CollectionShop[], key: "launch_monitors" | "brands_fitted"): [string, number][] {
  const counts = new Map<string, [string, number]>()
  for (const s of shops) {
    for (const value of new Map((s[key] ?? []).map((v) => [v.toLowerCase(), v])).values()) {
      const entry = counts.get(value.toLowerCase()) ?? [value, 0]
      entry[1]++
      counts.set(value.toLowerCase(), entry)
    }
  }
  return [...counts.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

function monitorBrands(shops: CollectionShop[]): string[] {
  return tally(shops, "launch_monitors").map(([brand]) => brand)
}

function priceRange(shops: CollectionShop[]): { min: number; max: number } | null {
  const priced = shops.filter((s) => s.fitting_price_min != null && s.fitting_price_min > 0)
  if (!priced.length) return null
  return {
    min: Math.min(...priced.map((s) => s.fitting_price_min!)),
    max: Math.max(...priced.map((s) => s.fitting_price_max ?? s.fitting_price_min!)),
  }
}

function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ""
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

/** "A, B and C", or "A, B, C and 4 more" past the limit. */
function listSome(items: string[], limit: number): string {
  return items.length <= limit
    ? listWords(items)
    : `${items.slice(0, limit).join(", ")} and ${items.length - limit} more`
}

/** "5 of the 12 shops" / "All 12 shops" — callers guarantee 2+ shops. */
function shareOf(count: number, total: number, noun = "shops"): string {
  return count === total ? `All ${total} ${noun}` : `${count} of the ${total} ${noun}`
}

/** Picks the verb for a shareOf() subject. */
const verb = (count: number, singular: string, plural: string) => (count === 1 ? singular : plural)

/** "TrackMan (4 shops), Foresight (2) and GCQuad (1)" */
function countedList(counts: [string, number][], limit: number): string {
  return listWords(
    counts
      .slice(0, limit)
      .map(([name, n], i) => `${name} (${n}${i === 0 ? ` ${n === 1 ? "shop" : "shops"}` : ""})`),
  )
}

/** What the published prices on a page add up to; "" when nobody publishes one. */
function priceSentence(shops: CollectionShop[]): string {
  const priced = shops.filter((s) => s.fitting_price_min != null && s.fitting_price_min > 0)
  const range = priceRange(shops)
  if (!range) return ""
  if (priced.length === 1) return `${priced[0].name} publishes ${pricePhrase(priced[0])}.`
  const share = `${shareOf(priced.length, shops.length)} publish a fitting price`
  if (range.min === range.max) return `${share}, each starting at $${range.min}.`
  const starts = priced.map((s) => s.fitting_price_min!).sort((a, b) => a - b)
  const mid = starts.length / 2
  const median = Math.round((starts[Math.ceil(mid) - 1] + starts[Math.floor(mid)]) / 2)
  return `${share}. Prices run from $${range.min} to $${range.max}, with a median starting price of $${median}.`
}

function verifiedSentence(shops: CollectionShop[]): string {
  const verified = shops.filter(isVerified).length
  if (!verified) return ""
  if (shops.length === 1) return "The listing is claimed and verified by the shop's owner."
  return `${shareOf(verified, shops.length, "listings")} ${verb(verified, "is", "are")} claimed and verified by the shop's owner.`
}

/** Shared data sentences for the city, state and category intros. Each one is
    left out when no shop on the page has the data behind it. */
function dataSentences(shops: CollectionShop[]): string {
  const parts = [priceSentence(shops)]

  const brands = tally(shops, "brands_fitted")
  if (brands.length) {
    parts.push(
      brands[0][1] > 1
        ? `The brands fitted at the most shops are ${countedList(brands, 4)}.`
        : `Brands fitted include ${listWords(brands.slice(0, 4).map(([b]) => b))}.`,
    )
  }

  const monitors = tally(shops, "launch_monitors")
  if (monitors.length) {
    parts.push(
      shops.length > 1
        ? `Launch monitors on record: ${countedList(monitors, 4)}.`
        : `Launch monitors on record: ${listWords(monitors.slice(0, 4).map(([m]) => m))}.`,
    )
  }

  parts.push(verifiedSentence(shops))

  const independent = shops.filter((s) => s.ownership_type === "independent").length
  if (independent > 0 && shops.length > 1) {
    parts.push(`${shareOf(independent, shops.length)} ${verb(independent, "is", "are")} independently owned.`)
  }
  return parts.filter(Boolean).join(" ")
}

/** Opening sentence: how many shops are listed, and how many fit clubs.
    `where` completes "listed …", e.g. "in Austin, Texas". */
function countSentence(shops: CollectionShop[], where: string): string {
  const fitting = shops.filter((s) => s.offers_fitting).length
  if (shops.length === 1) {
    return `${shops[0].name} is the one golf shop listed ${where}${fitting ? ", and it offers club fitting" : ""}.`
  }
  return fitting
    ? `${shareOf(fitting, shops.length, "golf shops")} listed ${where} ${verb(fitting, "offers", "offer")} club fitting.`
    : `${shops.length} golf shops are listed ${where}.`
}

export function stateIntro(stateName: string, shops: CollectionShop[], cityCount: number): string {
  const where = cityCount > 1 ? `across ${cityCount} cities in ${stateName}` : `in ${stateName}`
  return [countSentence(shops, where), dataSentences(shops)].filter(Boolean).join(" ")
}

export function cityIntro(city: string, stateName: string, shops: CollectionShop[]): string {
  // Repair demand lands on city pages (GSC: "golf repair shop", "golf club
  // repair near me"), so say it wherever a listed shop offers the service.
  const repair = repairShops(shops).length
  const repairSentence =
    repair === 0
      ? ""
      : shops.length === 1
        ? "It also offers club repair."
        : `${shareOf(repair, shops.length)} ${verb(repair, "offers", "offer")} club repair.`
  return [countSentence(shops, `in ${city}, ${stateName}`), dataSentences(shops), repairSentence]
    .filter(Boolean)
    .join(" ")
}

export function categoryIntro(label: string, shops: CollectionShop[], stateCount: number): string {
  const opening = `Browse ${shops.length} ${label.toLowerCase()} across ${stateCount} ${
    stateCount === 1 ? "state" : "states"
  }, with fitting prices, launch monitor technology, and ownership shown where we've verified them.`
  const data = dataSentences(shops)
  const closing = `Compare ratings, services, and locations to find the right option for your game.`
  return [opening, data, closing].filter(Boolean).join(" ")
}

/* ── Data-driven FAQ helpers ──
   A minimal structural type so collection pages can pass their shop arrays
   straight in. Answering with each page's REAL data (top-rated shop, fitting
   count) makes every page unique — and gives Google/AI engines a concrete,
   quotable answer instead of boilerplate. */
export interface ShopFact {
  name: string
  rating: number | null
  offers_fitting: boolean | null
}

/** ShopFact plus the enrichment columns the collection pages already fetch
    (CARD_FIELDS) — used to build data-driven intros and FAQs. All optional so
    plain ShopFact arrays still type-check. */
export interface CollectionShop extends ShopFact {
  launch_monitors?: string[] | null
  fitting_price_min?: number | null
  fitting_price_max?: number | null
  ownership_type?: string | null
  services_array?: string[] | null
  brands_fitted?: string[] | null
  claimed_at?: string | null
}

function repairShops(shops: CollectionShop[]): CollectionShop[] {
  return shops.filter((s) => s.services_array?.includes("Club Repair"))
}

const names = (shops: ShopFact[]) => shops.map((s) => s.name)

/**
 * FAQs for a city or state page. Every question is answered from this page's own
 * shops and dropped when they can't answer it, so no two places share an answer.
 * A lone shop gets none: its facts are already in the intro and on its listing.
 */
export function placeFaqs(place: string, shops: CollectionShop[]): FaqItem[] {
  const total = shops.length
  if (total < 2) return []
  const items: FaqItem[] = []

  const fitters = shops.filter((s) => s.offers_fitting)
  if (fitters.length) {
    items.push({
      question: `Where can I get fitted for golf clubs in ${place}?`,
      answer:
        fitters.length === 1
          ? `${fitters[0].name} is the one shop of the ${total} listed in ${place} with club fitting on record.`
          : `${shareOf(fitters.length, total)} listed in ${place} offer club fitting: ${listSome(names(fitters), 5)}.`,
    })
  }

  const price = priceSentence(shops)
  if (price) {
    const lowest = priceRange(shops)!.min
    const cheapest = shops.filter((s) => s.fitting_price_min === lowest)
    const several = shops.filter((s) => s.fitting_price_min != null && s.fitting_price_min > 0).length > 1
    items.push({
      question: `How much does a golf club fitting cost in ${place}?`,
      answer: several
        ? `${price} The lowest starting price, $${lowest}, is at ${listSome(names(cheapest), 3)}.`
        : `${price} It is the only ${place} shop listed here with a published price.`,
    })
  }

  const verified = shops.filter(isVerified)
  if (verified.length) {
    items.push({
      question: `How many ${place} listings are verified by the shop's owner?`,
      answer: `${shareOf(verified.length, total)}: ${listSome(names(verified), 5)}.`,
    })
  }

  const brands = tally(shops, "brands_fitted")
  if (brands.length) {
    const listing = shops.filter((s) => s.brands_fitted?.length).length
    items.push({
      question: `Which club brands can I get fitted for in ${place}?`,
      answer: `${shareOf(listing, total)} ${verb(listing, "has", "have")} fitted brands on record: ${countedList(brands, 8)}.`,
    })
  }

  const monitors = tally(shops, "launch_monitors")
  if (monitors.length) {
    const listing = shops.filter((s) => s.launch_monitors?.length).length
    items.push({
      question: `What launch monitors do ${place} club fitters use?`,
      answer: `${shareOf(listing, total)} ${verb(listing, "has", "have")} a launch monitor on record: ${countedList(monitors, 6)}.`,
    })
  }

  // Answers the "golf club repair near me" queries GSC shows landing here.
  const repair = repairShops(shops)
  if (repair.length) {
    items.push({
      question: `Where can I get golf clubs repaired in ${place}?`,
      answer: `${shareOf(repair.length, total)} ${verb(repair.length, "offers", "offer")} club repair: ${listSome(names(repair), 5)}.`,
    })
  }

  const rated = fitters.filter((s) => s.rating != null && s.rating >= 4)
  if (rated.length) {
    const best = Math.max(...rated.map((s) => s.rating!))
    const top = rated.filter((s) => s.rating === best)
    items.push({
      question: `Who is the highest-rated club fitter in ${place}?`,
      answer:
        top.length === 1
          ? `${top[0].name} has the highest Google rating of the fitters listed in ${place}, at ${best}/5.`
          : `${top.length} fitters listed in ${place} share the highest Google rating, ${best}/5: ${listSome(names(top), 5)}.`,
    })
  }
  return items
}

/* ── Generic FAQs (category pages only) ── */
function baseFittingFaqs(opts: { skipCost?: boolean } = {}): FaqItem[] {
  return [
    {
      question: "What is golf club fitting?",
      answer:
        "Club fitting is the process of matching golf clubs to your swing, body, and goals — adjusting factors like shaft, length, lie angle, loft, and grip. A proper fitting can improve consistency, distance, and accuracy.",
    },
    // The generic cost FAQ is dropped when the page has a data-driven local
    // price FAQ, so a page never asks the cost question twice.
    ...(opts.skipCost
      ? []
      : [
          {
            question: "How much does a club fitting cost?",
            answer:
              "Prices vary by shop and fitting type, but a single-club fitting often ranges from around $50 to $150, while a full-bag fitting can cost more. Many retailers credit the fitting fee toward clubs you purchase.",
          },
        ]),
    {
      question: "How long does a fitting take?",
      answer:
        "A single-club fitting typically takes 30–60 minutes, while a full-bag fitting can take two hours or more. It's best to book ahead so the fitter can allocate enough time.",
    },
  ]
}

export function categoryFaqs(label: string, shops: CollectionShop[] = []): FaqItem[] {
  const lower = label.toLowerCase()

  // Category-scoped variants of the data-driven FAQs — same real data as the
  // state/city helpers, phrased for a nationwide category page.
  const price = priceRange(shops)
  const priceFaq: FaqItem | null = price
    ? {
        question: `How much does a fitting cost at ${lower}?`,
        answer: `Among the ${lower} in this directory that publish prices, ${
          price.max > price.min
            ? `fitting prices range from $${price.min} to $${price.max}`
            : `fitting prices start at $${price.min}`
        }. Nationally, a single-club fitting typically runs $50–$150 and a full-bag fitting more; many shops credit the fee toward clubs you buy.`,
      }
    : null

  const brands = monitorBrands(shops)
  const techFaq: FaqItem | null = brands.length
    ? {
        question: `What launch monitor technology do ${lower} use?`,
        answer: `${label} with verified fitting technology in this directory use ${listWords(brands.slice(0, 5))}. Each listing shows the shop's equipment where we've confirmed it.`,
      }
    : null

  const rated = shops.filter((s) => s.rating != null && s.rating >= 4)
  const top = rated.length
    ? rated.reduce((a, b) => ((b.rating ?? 0) > (a.rating ?? 0) ? b : a))
    : null
  const topFaq: FaqItem | null = top
    ? {
        question: `Who is the highest-rated of the ${lower} in this directory?`,
        answer: `${top.name} is currently the highest-rated, with a ${top.rating}/5 rating. Ratings change as new reviews come in, so compare the listings above before you book.`,
      }
    : null

  return [
    {
      question: `What should I look for when choosing ${lower}?`,
      answer: `Compare ratings, the specific services offered, and proximity to you. Listings that offer custom fitting, modern technology, and strong reviews are a good starting point.`,
    },
    ...[priceFaq, techFaq, topFaq].filter((f): f is FaqItem => f !== null),
    ...baseFittingFaqs({ skipCost: priceFaq !== null }),
  ]
}

/* ── Listing page (/listing/[slug]) ──
   A summary paragraph, fact rows and FAQs for each shop profile. Every sentence
   states stored fields and nothing else, and is left out when its field is
   empty. The summary is plain, self-contained prose that an answer engine can
   quote when asked "who does club fitting in {city}?". */

/** Noun for the opening sentence; null when neither column says what the shop is. */
function shopDescriptor(shop: Shop): string | null {
  if (shop.ownership_type === "national_chain") return "national fitting chain location"
  const ownership = ownershipLabel(shop.ownership_type)
  if (ownership) return ownership.toLowerCase()
  switch (shop.shop_type) {
    case "Clubfitter":             return "club fitter"
    case "Retailer":               return "golf retailer"
    case "Simulator":              return "golf simulator venue"
    case "Golf Course / Pro Shop": return "golf pro shop"
    case "Instruction":            return "golf instruction business"
    case "Driving Range":          return "driving range"
    default:                       return null
  }
}

/** "fitting prices from $150 to $400" — the caller has checked a price exists. */
function pricePhrase(shop: { fitting_price_min?: number | null; fitting_price_max?: number | null }): string {
  const { fitting_price_min: min, fitting_price_max: max } = shop
  if (min != null && max != null && max !== min) return `fitting prices from $${min} to $${max}`
  if (min != null) return `fitting prices starting at $${min}`
  return `fitting prices up to $${max}`
}

const hasPrice = (shop: Shop) => shop.fitting_price_min != null || shop.fitting_price_max != null

/** Only these two fields say the shop fits clubs. A launch monitor alone
    doesn't: simulator bars have them too. */
const fitsClubs = (shop: Shop) => Boolean(shop.offers_fitting) || hasPrice(shop)

/** "indoor" / "outdoor"; null when unset or stored as "Unknown". */
function fittingSetting(shop: Shop): string | null {
  const setting = shop.fitting_environment?.trim().toLowerCase()
  return setting && setting !== "unknown" ? setting : null
}

export function listingSummary(shop: Shop): string {
  const parts: string[] = []

  const place = [shop.city && expandCityName(shop.city), shop.state].filter(Boolean).join(", ")
  const descriptor = shopDescriptor(shop)
  if (descriptor) {
    const article = /^[aeiou]/.test(descriptor) ? "an" : "a"
    parts.push(`${shop.name} is ${article} ${descriptor}${place ? ` in ${place}` : ""}.`)
  } else if (place) {
    parts.push(`${shop.name} is in ${place}.`)
  }

  if (fitsClubs(shop)) {
    const setting = fittingSetting(shop)
    const fitting = `It offers ${setting ? `${setting} ` : ""}club fitting`
    parts.push(hasPrice(shop) ? `${fitting}, with published ${pricePhrase(shop)}.` : `${fitting}.`)
  }
  if (shop.brands_fitted?.length) parts.push(`Brands fitted: ${listWords(shop.brands_fitted)}.`)
  if (shop.launch_monitors?.length) parts.push(`Launch monitors on record: ${listWords(shop.launch_monitors)}.`)
  if (shop.bay_count) parts.push(`It has ${shop.bay_count} fitting ${shop.bay_count === 1 ? "bay" : "bays"}.`)
  if (shop.in_house_build) parts.push("Clubs are built in-house.")
  if (shop.mobile_fitting) parts.push("Mobile fitting is available.")
  if (shop.credentials?.length) parts.push(`Credentials on record: ${listWords(shop.credentials)}.`)
  if (shop.year_established != null) parts.push(`The shop was established in ${shop.year_established}.`)
  if (shop.rating && shop.rating > 0) {
    parts.push(
      shop.reviews && shop.reviews > 0
        ? `It is rated ${shop.rating}/5 on Google across ${shop.reviews} ${shop.reviews === 1 ? "review" : "reviews"}.`
        : `It is rated ${shop.rating}/5 on Google.`,
    )
  }
  if (isVerified(shop)) parts.push("The listing is claimed and verified by the shop's owner.")

  return parts.join(" ")
}

export interface FactRow {
  label: string
  value: string
  note?: string
}

/** The fitting facts shown first on a listing page, most useful first. */
export function listingFactRows(shop: Shop): FactRow[] {
  const price = formatFittingPrice(shop.fitting_price_min, shop.fitting_price_max)
  const fits = fitsClubs(shop)
  const setting = fits ? fittingSetting(shop) : null
  const rows: (FactRow | null)[] = [
    price ? { label: "Fitting price", value: price, note: "reported from shop website" } : null,
    shop.offers_fitting ? { label: "Club fitting", value: "Available" } : null,
    setting ? { label: "Fitting environment", value: setting[0].toUpperCase() + setting.slice(1) } : null,
    fits && shop.public_fitting ? { label: "Open to the public", value: "Yes" } : null,
    shop.brands_fitted?.length ? { label: "Brands fitted", value: shop.brands_fitted.join(" · ") } : null,
    shop.launch_monitors?.length ? { label: "Launch monitors", value: shop.launch_monitors.join(" · ") } : null,
    shop.credentials?.length ? { label: "Credentials", value: shop.credentials.join(" · ") } : null,
    shop.bay_count ? { label: "Fitting bays", value: String(shop.bay_count) } : null,
    shop.mobile_fitting ? { label: "Mobile fitting", value: "Available" } : null,
    shop.in_house_build ? { label: "Club building", value: "In-house" } : null,
    shop.year_established != null ? { label: "Established", value: String(shop.year_established) } : null,
  ]
  return rows.filter((r): r is FactRow => r !== null)
}

/** Reader-facing names for provenance-ledger attributes. Anything not listed
    here isn't shown on the page and so isn't mentioned. */
const OWNER_FACT_LABELS: Record<string, string> = {
  fitting_price_min: "fitting price",
  fitting_price_max: "fitting price",
  offers_fitting: "club fitting",
  brands_fitted: "brands fitted",
  launch_monitors: "launch monitors",
  credentials: "credentials",
  bay_count: "fitting bays",
  mobile_fitting: "mobile fitting",
  in_house_build: "club building",
  year_established: "year established",
  services_array: "services",
  working_hours: "hours",
  ownership_type: "ownership",
  street: "street address",
  phone: "phone",
  website: "website",
}

/** "Confirmed by the shop's owner: brands fitted, services and phone." */
export function ownerConfirmedSentence(attributes: string[]): string | null {
  const labels = Object.entries(OWNER_FACT_LABELS)
    .filter(([attribute]) => attributes.includes(attribute))
    .map(([, label]) => label)
  return labels.length ? `Confirmed by the shop's owner: ${listWords([...new Set(labels)])}.` : null
}

/** Brand → its fitting guide. */
const BRAND_GUIDES: Record<string, string> = {
  ping: "ping-fitting",
  titleist: "titleist-fitting",
  taylormade: "taylormade-fitting",
  callaway: "callaway-fitting",
  mizuno: "mizuno-fitting",
  srixon: "srixon-cleveland-fitting",
  cleveland: "srixon-cleveland-fitting",
}

/** Two guides for a listing page: always the cost guide, plus the one that fits
    this shop. A brand guide only suits a shop that fits that brand alone; most
    fit many, and there the question is how to choose a fitter. */
export function listingGuideSlugs(shop: Shop): string[] {
  const brandGuides = new Set((shop.brands_fitted ?? []).map((b) => BRAND_GUIDES[b.trim().toLowerCase()]))
  const [brandGuide] = brandGuides
  const second =
    brandGuides.size === 1 && brandGuide
      ? brandGuide
      : shop.ownership_type === "national_chain"
        ? "club-champion-vs-independent-fitter"
        : "how-to-choose-a-club-fitter"
  return ["golf-club-fitting-cost", second]
}

export function listingFaqs(shop: Shop): FaqItem[] {
  const place = [shop.city && expandCityName(shop.city), shop.state_code].filter(Boolean).join(", ")
  const monitors = shop.launch_monitors ?? []
  const brands = shop.brands_fitted ?? []
  const setting = fittingSetting(shop)
  const items: (FaqItem | null)[] = [
    fitsClubs(shop)
      ? {
          question: `Does ${shop.name} offer golf club fitting?`,
          answer: `Yes. ${shop.name} offers ${setting ? `${setting} ` : ""}club fitting${place ? ` in ${place}` : ""}.`,
        }
      : null,
    hasPrice(shop)
      ? {
          question: `How much does a club fitting cost at ${shop.name}?`,
          answer: `${shop.name} publishes ${pricePhrase(shop)}.`,
        }
      : null,
    monitors.length
      ? {
          question: `What launch monitor technology does ${shop.name} use?`,
          answer: `${shop.name} has ${listWords(monitors)} on record.`,
        }
      : null,
    brands.length
      ? {
          question: `What club brands does ${shop.name} fit?`,
          answer: `${shop.name} ${shop.ownership_type === "independent" ? "is independently owned and " : ""}has ${
            brands.length
          } fitted ${brands.length === 1 ? "brand" : "brands"} on record: ${listWords(brands)}.`,
        }
      : null,
    shop.street && shop.city
      ? {
          question: `Where is ${shop.name} located?`,
          answer: `${shop.name} is at ${[shop.street, shop.city, `${shop.state} ${shop.postal_code ?? ""}`.trim()].join(", ")}.`,
        }
      : null,
  ]
  const faqs = items.filter((f): f is FaqItem => f !== null)
  // One lone question makes a thin FAQ block — skip the section entirely.
  return faqs.length >= 2 ? faqs : []
}

/* ── Repair landing page (/repair) ── */
export function repairIntro(shopCount: number, stateCount: number): string {
  return `Golf club repair keeps a good set in play for a fraction of the cost of replacing it. The ${shopCount} shops listed here across ${stateCount} ${
    stateCount === 1 ? "state" : "states"
  } offer repair services like regripping, reshafting, and loft and lie adjustment alongside fitting and retail. Compare ratings and services, then contact the shop directly for a quote.`
}

export function repairFaqs(shops: ShopFact[] = []): FaqItem[] {
  return [
    {
      question: "How much does golf club repair cost?",
      answer:
        "Typical US prices: regripping runs about $3–$15 per club plus the grip, reshafting an iron or wood about $20–$45 plus the shaft, and a loft or lie adjustment about $5–$10 per club. Prices vary by shop and shaft, so confirm before you commit.",
    },
    {
      question: "Is it worth repairing golf clubs instead of replacing them?",
      answer:
        "Usually yes for clubs you like: fresh grips, a shaft that matches your swing, or corrected loft and lie can make a familiar set perform like new for far less than a new set. Replacement makes more sense when heads are worn out or the technology gap is large.",
    },
    {
      question: "How do I find golf club repair near me?",
      answer:
        "Every shop on this page offers club repair — use the state links above to narrow to your area, or search the full directory and filter by the Club Repair service to compare ratings and contact details near you.",
    },
    {
      question: "How long does golf club repair take?",
      answer:
        "Regrips are often same-day once the solvent sets, while reshafts and loft/lie adjustments typically take a few days depending on parts and the shop's queue. Ask the shop for turnaround when you get your quote.",
    },
    ...[topRatedRepairFaq(shops)].filter((f): f is FaqItem => f !== null),
  ]
}

function topRatedRepairFaq(shops: ShopFact[]): FaqItem | null {
  const rated = shops.filter((s) => s.rating != null && s.rating >= 4)
  if (!rated.length) return null
  const top = rated.reduce((a, b) => ((b.rating ?? 0) > (a.rating ?? 0) ? b : a))
  return {
    question: "Who is the highest-rated golf club repair shop in the directory?",
    answer: `${top.name} is currently the highest-rated shop offering club repair in this directory, with a ${top.rating}/5 rating. Ratings change as new reviews come in, so compare the listings above before you book.`,
  }
}
