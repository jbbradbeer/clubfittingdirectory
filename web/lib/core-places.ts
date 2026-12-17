import { US_STATES } from "@/lib/constants"
import { haversineMiles } from "@/lib/geo"
import { isCoreCity, isCoreListing, isCoreState, type CoreShop } from "@/lib/index-policy"
import { toCitySlug } from "@/lib/slugs"

/**
 * The cities and states Google is invited to index, as link targets. Pure, and
 * built on the same rules as the robots tags (lib/index-policy.ts), so internal
 * links always point at the pages we want ranked.
 */
export type CorePlaceRow = CoreShop & {
  slug: string
  city: string | null
  state_code: string | null
  latitude?: number | null
  longitude?: number | null
}

export type CoreCity = {
  name: string
  slug: string
  stateCode: string
  /** Core shops in the city, not every listed shop. */
  count: number
  /** First located core shop; null when none has coordinates. */
  lat: number | null
  lng: number | null
}

export type CoreState = { name: string; stateCode: string; count: number }

const byCountThenName = (a: { count: number; name: string }, b: { count: number; name: string }) =>
  b.count - a.count || a.name.localeCompare(b.name)

/** Every core city, most core shops first. */
export function coreCities(rows: CorePlaceRow[]): CoreCity[] {
  const cities = new Map<string, CoreCity>()
  for (const row of rows) {
    if (!row.city || !row.state_code || !isCoreListing(row)) continue
    const slug = toCitySlug(row.city, row.state_code)
    const city = cities.get(slug) ?? {
      name: row.city, slug, stateCode: row.state_code.toUpperCase(), count: 0, lat: null, lng: null,
    }
    city.count++
    if (city.lat === null && row.latitude != null && row.longitude != null) {
      city.lat = row.latitude
      city.lng = row.longitude
    }
    cities.set(slug, city)
  }
  return [...cities.values()].filter((c) => isCoreCity(c.count)).sort(byCountThenName)
}

/** Core cities other than this one, closest first. Cities we can't place on the
    map (or all of them, when the page's own city can't be) keep their order and
    come last. */
export function nearestCoreCities(
  cities: CoreCity[],
  from: { slug: string; lat: number | null; lng: number | null },
): CoreCity[] {
  const distance = (c: CoreCity) =>
    from.lat === null || from.lng === null || c.lat === null || c.lng === null
      ? Number.MAX_VALUE
      : haversineMiles(from.lat, from.lng, c.lat, c.lng)
  return cities
    .filter((c) => c.slug !== from.slug)
    .map((city) => ({ city, miles: distance(city) }))
    .sort((a, b) => a.miles - b.miles)
    .map(({ city }) => city)
}

/** Which neighbours a listing page links: up to six inside the metro area, or
    the four closest when the metro has fewer than four. Expects the list sorted
    by distance. */
export function pickNearby<T extends { distanceMi: number }>(sorted: T[]): T[] {
  const METRO_MI = 25
  const metro = sorted.filter((s) => s.distanceMi <= METRO_MI)
  return metro.length >= 4 ? metro.slice(0, 6) : sorted.slice(0, 4)
}

/** Every core state, most core shops first. */
export function coreStates(rows: CorePlaceRow[]): CoreState[] {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row.state_code || !isCoreListing(row)) continue
    const code = row.state_code.toUpperCase()
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  return US_STATES
    .map(({ code, name }) => ({ name, stateCode: code, count: counts.get(code) ?? 0 }))
    .filter((s) => isCoreState(s.count))
    .sort(byCountThenName)
}
