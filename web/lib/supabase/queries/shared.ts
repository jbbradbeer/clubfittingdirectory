import type { Shop } from "@/types/shop"
import { haversineMiles } from "@/lib/geo"
import { CORE_FIELDS, isCityIndexable } from "@/lib/index-policy"
import { log } from "@/lib/logger"
import { toCitySlug } from "@/lib/slugs"

/* ─────────────────────────────────────────────────────────
   Shared query helpers — single source of truth used by both
   shops.ts (server) and listings.ts (browser). Previously these
   were duplicated in both files and could silently drift apart.
   ───────────────────────────────────────────────────────── */

/* The columns fetched for card/grid views (lighter than SELECT *). */
export const CARD_FIELDS = [
  "id", "slug", "name", "shop_type", "primary_service",
  "city", "state", "state_code", "phone", "website",
  "rating", "rating_tier", "reviews", "photos_count", "has_photos",
  "offers_fitting", "fitting_environment", "services", "services_array",
  "num_services", "verified", "location_link", "is_featured", "listing_tier",
  "verified_expires_at", "claimed_at", "latitude", "longitude",
  "launch_monitors", "ownership_type", "fitting_price_min", "fitting_price_max",
].join(", ")

/* CARD_FIELDS plus whatever isCoreListing() needs, for the server-rendered
   city/state/nearby queries that must tell core listings apart. Kept out of
   CARD_FIELDS so the browser's directory search stays light. */
export const CARD_AND_CORE_FIELDS = [
  ...new Set([...CARD_FIELDS.split(", "), ...CORE_FIELDS.split(", ")]),
].join(", ")

/* Every shops column the public (anon) key may read — the full listing page
   uses this instead of SELECT *. Must match the column GRANT in migration
   021_hide_private_shop_columns.sql: owner_email, owner_title and
   outreach_ready are private (service-role only), so a SELECT * from the anon
   key would be rejected. Add new public columns here AND in a GRANT. */
export const PUBLIC_SHOP_FIELDS = [
  "id", "slug", "name", "shop_type", "primary_service", "query",
  "street", "city", "state", "state_code", "postal_code", "time_zone",
  "phone", "website", "location_link", "google_place_id",
  "latitude", "longitude", "location",
  "rating", "rating_tier", "reviews", "photos_count", "has_photos",
  "offers_fitting", "fitting_environment", "public_fitting", "mobile_fitting",
  "in_house_build", "bay_count", "brands_fitted", "launch_monitors",
  "credentials", "ownership_type", "is_chain", "year_established", "about",
  "area_service", "fitting_price_min", "fitting_price_max",
  "services", "services_array", "services_source", "num_services",
  "working_hours", "open_on_weekends", "business_status",
  "verified", "verified_at", "verified_expires_at", "verified_plan",
  "claimed_at", "is_featured", "listing_tier",
  "status", "created_at", "updated_at",
].join(", ")

/* NOTE: card/grid queries cast their rows to Shop even though only the
   CARD_FIELDS columns are actually selected — the other ~15 columns are
   undefined at runtime. Card consumers must only rely on CARD_FIELDS columns. */

/* Strip characters that have structural meaning inside a PostgREST `.or()` /
   `.ilike` filter string (commas separate clauses, parens group them, % and \
   are LIKE wildcards/escapes), so a visitor's search text can't break or alter
   the query. */
export function sanitizeSearchTerm(input: string): string {
  return (
    input
      // Treat every apostrophe variant as a single-character wildcard (_) so a
      // search matches the stored name regardless of which apostrophe the
      // keyboard produced. macOS/iOS "smart quotes" silently turns a typed '
      // into a curly ’ (U+2019); the data uses straight apostrophes, so without
      // this "Pete’s" would never match the stored "Pete's".
      .replace(/['’‘`´]/g, "_")
      // Strip characters that have structural meaning inside a PostgREST `.or()`
      // / `.ilike` filter string (commas separate clauses, parens group them, %
      // and \ are LIKE wildcards/escapes), so a visitor's search text can't
      // break or alter the query.
      .replace(/[,()%\\*]/g, " ")
      .trim()
      // No real search is longer than this; without a cap a 50 KB `q` becomes a
      // 50 KB ILIKE pattern run against every row, twice (count + data).
      .slice(0, 80)
  )
}

/* Escape a value for use as an EXACT (case-insensitive) match inside a
   PostgREST `.ilike()`: `%` and `_` are LIKE wildcards and `\` is the escape
   character, so a raw email like "%@%" would match every row. Use this when
   the input must match literally; use sanitizeSearchTerm for free-text search
   where wildcards are wanted. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/* PostgREST (Supabase's API layer) silently caps every response at 1,000 rows.
   The shops table passed that size in June 2026, which silently truncated the
   sitemap, generateStaticParams, and the homepage stats — ~267 shops vanished
   from Google with no error anywhere. Any "fetch all rows" query must go
   through this helper, which pages in 1,000-row chunks until a short page
   signals the end.

   The query returned by makeQuery MUST include a stable .order() (e.g.
   .order("id")) — without one Postgres guarantees no consistent ordering
   across pages, so rows could repeat or be skipped between chunks. */
export type PagedQuery<Row> = {
  range: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>
}

export async function fetchAllRows<Row>(
  makeQuery: () => PagedQuery<Row>,
): Promise<Row[]> {
  const PAGE = 1000
  const MAX_PAGES = 20 // runaway guard (20,000 rows) — raise when the table grows past this
  const all: Row[] = []
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await makeQuery().range(i * PAGE, (i + 1) * PAGE - 1)
    if (error) throw error
    const rows = data ?? []
    all.push(...rows)
    if (rows.length < PAGE) return all
  }
  log.error("fetchAllRows", `hit the ${MAX_PAGES * PAGE}-row guard — results may be truncated`)
  return all
}

/* ── Aggregate tallies shared by the state/category/homepage queries ── */

/** Count shops per state. Unsorted — callers sort by name or by count. */
export function tallyStates(
  rows: Array<{ state_code: string | null; state: string }>,
): { state_code: string; state: string; count: number }[] {
  const map: Record<string, { state: string; count: number }> = {}
  for (const row of rows) {
    if (!row.state_code) continue
    if (!map[row.state_code]) map[row.state_code] = { state: row.state, count: 0 }
    map[row.state_code].count++
  }
  return Object.entries(map).map(([state_code, { state, count }]) => ({
    state_code,
    state,
    count,
  }))
}

/** Count shops per shop_type (null → "Unknown"). */
export function tallyTypes(
  rows: Array<{ shop_type: string | null }>,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const t = row.shop_type ?? "Unknown"
    counts[t] = (counts[t] ?? 0) + 1
  }
  return counts
}

/** One entry per city, with the all-engine index gate its page uses. */
export function tallyCities(
  rows: { city: string | null; state_code: string | null; latitude: number | null; longitude: number | null }[],
): { citySlug: string; shopCount: number; indexable: boolean }[] {
  const cities = new Map<string, { count: number; anchor: { lat: number; lng: number } | null }>()
  const located: { slug: string; lat: number; lng: number }[] = []
  for (const row of rows) {
    if (!row.city || !row.state_code) continue
    const slug = toCitySlug(row.city, row.state_code)
    const entry = cities.get(slug) ?? { count: 0, anchor: null }
    entry.count++
    // First located shop becomes the anchor — mirrors nearbyForCity, which
    // anchors the "Other fitters near {city}" module on the city's first shop.
    if (entry.anchor === null && row.latitude != null && row.longitude != null) {
      entry.anchor = { lat: row.latitude, lng: row.longitude }
    }
    cities.set(slug, entry)
    if (row.latitude != null && row.longitude != null) {
      located.push({ slug, lat: row.latitude, lng: row.longitude })
    }
  }

  // Nearby fitters are only counted for one-shop cities (the rest index
  // outright), and only as far as the gate needs: two make a 3-fitter page.
  const NEARBY_RADIUS_MI = 60
  return [...cities.entries()].map(([citySlug, { count, anchor }]) => {
    let nearby = 0
    if (count < 2 && anchor) {
      for (const s of located) {
        if (s.slug === citySlug) continue
        if (haversineMiles(anchor.lat, anchor.lng, s.lat, s.lng) <= NEARBY_RADIUS_MI) {
          nearby++
          if (nearby >= 2) break
        }
      }
    }
    return { citySlug, shopCount: count, indexable: isCityIndexable(count, count + nearby) }
  })
}

export interface DirectoryFilters {
  q?: string           // free-text: name or city
  state?: string       // state_code e.g. "TX"
  shopTypes?: string[] // array of shop_type values
  services?: string[]  // partial match against services field
  ownership?: string[] // ownership_type values (see lib/fitter-classification.ts)
  fitting?: boolean    // offers_fitting = true
  fittingEnv?: string  // fitting_environment
  minRating?: number   // minimum rating (0–5)
  sort?: "rating" | "name" | "services" | "fitting"
  page?: number        // 1-based
  perPage?: number     // default 24
}

export interface DirectoryResult {
  shops: Shop[]
  total: number        // total matching rows (for pagination)
  page: number
  perPage: number
  totalPages: number
}

/* ── Directory listing query — single implementation shared by the browser
   client (listings.ts) and the server (shops.ts). The caller supplies its own
   Supabase client so the same filter/sort/pagination logic serves both. ── */
export async function queryListings(
  supabase: { from: (table: string) => any },
  filters: DirectoryFilters = {},
): Promise<DirectoryResult> {
  const page     = Math.max(1, filters.page    ?? 1)
  const perPage  = Math.max(1, filters.perPage ?? 24)
  const from     = (page - 1) * perPage
  const to       = from + perPage - 1

  const applyFilters = (q: any) => {
    if (filters.q) {
      const term = sanitizeSearchTerm(filters.q)
      if (term) q = q.or(`name.ilike.%${term}%,city.ilike.%${term}%,state.ilike.%${term}%`)
    }
    if (filters.state)                            q = q.eq("state_code", filters.state)
    if (filters.shopTypes?.length)                q = q.in("shop_type", filters.shopTypes)
    if (filters.services?.length) {
      const orClauses = filters.services
        .map((s) => sanitizeSearchTerm(s))
        .filter(Boolean)
        .map((s) => `services.ilike.%${s}%`)
        .join(",")
      if (orClauses) q = q.or(orClauses)
    }
    if (filters.ownership?.length)                q = q.in("ownership_type", filters.ownership)
    if (filters.fitting === true)                 q = q.eq("offers_fitting", true)
    if (filters.fittingEnv)                       q = q.eq("fitting_environment", filters.fittingEnv)
    if (filters.minRating && filters.minRating > 0) q = q.gte("rating", filters.minRating)
    return q
  }

  let countQ = applyFilters(
    supabase.from("shops").select("id", { count: "exact", head: true }).eq("status", "active"),
  )
  let dataQ = applyFilters(
    supabase.from("shops").select(CARD_FIELDS).eq("status", "active"),
  )

  // Sort
  if (filters.sort === "name") {
    dataQ = dataQ.order("name", { ascending: true })
  } else if (filters.sort === "services") {
    dataQ = dataQ
      .order("num_services", { ascending: false, nullsFirst: false })
      .order("rating",       { ascending: false, nullsFirst: false })
  } else if (filters.sort === "fitting") {
    dataQ = dataQ
      .order("offers_fitting", { ascending: false })
      .order("rating",         { ascending: false, nullsFirst: false })
  } else {
    dataQ = dataQ
      .order("is_featured", { ascending: false })
      .order("rating",      { ascending: false, nullsFirst: false })
  }

  // Stable tiebreaker: without a final unique sort key, rows that tie on the
  // chosen sort can shuffle between page requests (duplicated/skipped shops).
  dataQ = dataQ.order("id", { ascending: true }).range(from, to)

  const [{ count }, { data, error }] = await Promise.all([countQ, dataQ])
  if (error) throw error

  const total      = count ?? 0
  const totalPages = Math.max(1, Math.ceil(total / perPage))

  return {
    shops:      (data as unknown as Shop[]) ?? [],
    total,
    page,
    perPage,
    totalPages,
  }
}
