import { NextResponse } from "next/server"
import { revalidatePath, revalidateTag } from "next/cache"
import crypto from "node:crypto"
import { rateLimitOk, rateLimitPeek, clientIp } from "@/lib/rate-limit"
import { LISTING_SET_TAG } from "@/lib/supabase/server"
import { log } from "@/lib/logger"
import { pingIndexNow } from "@/lib/indexnow"
import {
  pathsForShop, listingSetChanged, listingSetDataChanged, mapNeedsRefresh, SITEMAP_PATHS, type ShopRow,
} from "@/lib/revalidate-paths"

/**
 * On-demand revalidation endpoint.
 *
 * WHY THIS EXISTS:
 * Listing pages are cached for 30 days (export const revalidate) to keep Vercel
 * ISR write volume low. That long window means a passive background refresh will
 * NOT pick up an edit for up to a month. This endpoint closes that gap: when a
 * shop row actually changes in Supabase, we rebuild ONLY the handful of pages
 * that show that shop — never the whole site.
 *
 * SECURITY:
 * Protected by a shared secret in REVALIDATE_SECRET. The caller must send it as
 *   Authorization: Bearer <secret>
 * (Supabase Database Webhooks let you add this header.) Without the secret the
 * request is rejected, so a stranger can't force-rebuild pages to run up costs.
 *
 * EXPECTED PAYLOAD (Supabase webhook shape):
 *   { type: "INSERT" | "UPDATE" | "DELETE", record: {...}, old_record: {...} }
 * A manual/test call can instead post a flat object: { slug, state_code, city, shop_type }.
 */

export const dynamic = "force-dynamic"

function secretMatches(provided: string, secret: string): boolean {
  const a = Buffer.from(provided)
  const b = Buffer.from(secret)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export async function POST(request: Request) {
  // ── Auth ──
  const secret = process.env.REVALIDATE_SECRET
  if (!secret) {
    log.error("api/revalidate", "REVALIDATE_SECRET is not set")
    return NextResponse.json({ error: "Revalidation is not configured." }, { status: 500 })
  }
  // Only FAILED attempts count toward the per-IP limit, so the secret can't be
  // brute forced but a bulk DB update (hundreds of valid webhooks from
  // Supabase's IP) is never throttled. The comparison itself is constant-time.
  const ip = clientIp(request)
  const limitKey = `revalidate-auth:${ip}`
  if (!rateLimitPeek(limitKey, 20)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 })
  }
  const auth = request.headers.get("authorization") ?? ""
  const provided = auth.replace(/^Bearer\s+/i, "").trim()
  if (!secretMatches(provided, secret)) {
    rateLimitOk(limitKey, 20, 10 * 60 * 1000) // record the failure
    log.warn("api/revalidate", "rejected request with bad secret", { ip })
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 })
  }

  // ── Parse payload ──
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 })
  }

  const type = typeof body.type === "string" ? body.type : "UPDATE"
  // Supabase webhook nests the row under record/old_record; a manual call can
  // pass the fields at the top level.
  const record = (body.record as ShopRow) ?? null
  const oldRecord = (body.old_record as ShopRow) ?? null
  const flat: ShopRow = record ?? {
    slug: body.slug as string | undefined,
    state_code: body.state_code as string | undefined,
    city: body.city as string | undefined,
    shop_type: body.shop_type as string | undefined,
    services: body.services as string | undefined,
  }

  // Collect the affected paths from the new row AND the old row (so a shop that
  // moves city/state/type invalidates both its old and new index pages).
  const paths = new Set<string>([...pathsForShop(flat), ...(oldRecord ? pathsForShop(oldRecord) : [])])

  // Inserts, deletes, and hiding/renaming a listing change the shop COUNT, so the site-wide aggregates need
  // refreshing too: homepage stats, the directory shell and the states index.
  // A plain content edit (UPDATE) does not touch counts, so we skip
  // these to keep the blast radius — and the write count — as small as possible.
  if (listingSetChanged(type, record, oldRecord)) {
    paths.add("/")
    paths.add("/directory")
    paths.add("/states")
  }
  if (mapNeedsRefresh(type, record, oldRecord)) paths.add("/map")

  // The homepage shows a "Top Rated" carousel ordered by rating + featured flag.
  // A plain UPDATE doesn't change shop counts, but if it changes one of those two
  // fields the carousel order can shift, so refresh the homepage too — and only
  // then, to keep the blast radius minimal.
  if (type === "UPDATE" && record && oldRecord) {
    const ratingChanged = record.rating !== oldRecord.rating
    const featuredChanged = record.is_featured !== oldRecord.is_featured
    // listing_tier drives the paid Featured badge + card tag priority;
    // claimed_at drives the free Verified badge.
    const tierChanged = record.listing_tier !== oldRecord.listing_tier
    const claimedChanged = record.claimed_at !== oldRecord.claimed_at
    if (ratingChanged || featuredChanged || tierChanged || claimedChanged) paths.add("/")
  }

  if (paths.size === 0) {
    return NextResponse.json({ ok: true, revalidated: [], note: "No identifiable shop in payload." })
  }

  // Expire the cached "every shop" reads first, so the sitemaps rebuild from
  // fresh data rather than a cached database response.
  if (listingSetDataChanged(type, record, oldRecord)) revalidateTag(LISTING_SET_TAG, { expire: 0 })
  for (const p of [...paths, ...SITEMAP_PATHS]) revalidatePath(p)

  // Nudge Bing/AI search to recrawl the refreshed pages (never throws). Pages
  // only: IndexNow takes page URLs, not sitemaps.
  await pingIndexNow([...paths])

  return NextResponse.json({ ok: true, type, revalidated: [...paths, ...SITEMAP_PATHS] })
}
