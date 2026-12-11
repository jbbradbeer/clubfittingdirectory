import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { notifyNewFittingRequest } from "@/lib/email"
import { NOTIFY_ADMIN_TO } from "@/lib/email-guard"
import { confirmToGolfer, knownShopEmails } from "@/lib/leads/relay"
import { heldEmailRecipient, returnAllowance, takeAllowance, type Allowance } from "@/lib/leads/allowance"
import { sendHeldRequestPayLink } from "@/lib/email"
import { featuredPayUrl } from "@/lib/featured-link"
import { log } from "@/lib/logger"
import { rateLimitOk, clientIp } from "@/lib/rate-limit"
import { str, isValidEmail, parseJsonBody, invalidBodyResponse, honeypotTripped } from "@/lib/api/validation"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Public "Request a Fitting" endpoint — the booking engine's intake.
 * POST /api/request-fitting  → saves to fitting_requests with the server key
 * (the public key has no access to that table, migration 024), then best-effort:
 * claimed shop → owner emailed; unclaimed → founder alerted to relay it; golfer
 * gets a confirmation. The save always happens first so no lead is lost.
 *
 * ONE FREE REQUEST PER SHOP (migration 029, lib/leads/allowance.ts): once a
 * shop that isn't paid Featured has had its free request, new ones are saved
 * as 'held_payment'. The founder still gets every detail (flagged HELD); the
 * shop gets a "request waiting" email with its Featured pay link and no golfer
 * details. Paying releases them (lib/leads/held.ts).
 */

const VALID_FITTING_TYPES = new Set([
  "driver", "irons", "wedges", "putter", "full_bag", "other",
])
const VALID_TIMES = new Set(["morning", "afternoon", "evening", "flexible"])

export async function POST(request: Request) {
  // Rate limit: 5 requests per IP per 10 minutes. A real golfer submits once;
  // this only stops floods (spam bots, runaway scripts).
  if (!rateLimitOk(`request-fitting:${clientIp(request)}`, 5, 10 * 60 * 1000)) {
    log.warn("api/request-fitting", "rate limited", { ip: clientIp(request) })
    return NextResponse.json(
      { error: "Too many requests. Please try again in a few minutes." },
      { status: 429 },
    )
  }

  const body = await parseJsonBody(request)
  if (!body) return invalidBodyResponse()
  if (honeypotTripped(body)) return NextResponse.json({ ok: true })

  // ── Validate ──
  const shopId        = str(body.shop_id, 60)
  const shopSlug      = str(body.shop_slug, 200)
  const shopName      = str(body.shop_name, 200)
  const visitorName   = str(body.visitor_name, 120)
  const visitorEmail  = str(body.visitor_email, 200)
  const visitorPhone  = str(body.visitor_phone, 40)
  const fittingType   = str(body.fitting_type, 40)
  const preferredDate = str(body.preferred_date, 40)
  const preferredTime = str(body.preferred_time, 20)
  const notes         = str(body.notes, 1000)

  const errors: string[] = []
  if (visitorName.length < 2) errors.push("Your name is required.")
  if (!visitorEmail) errors.push("Your email is required.")
  else if (!isValidEmail(visitorEmail)) errors.push("Enter a valid email.")
  if (fittingType && !VALID_FITTING_TYPES.has(fittingType)) errors.push("Invalid fitting type.")
  if (preferredTime && !VALID_TIMES.has(preferredTime)) errors.push("Invalid preferred time.")
  if (preferredDate) {
    // <input type="date"> sends YYYY-MM-DD. Allow yesterday (UTC) so a
    // visitor west of UTC picking "today" isn't rejected.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) || Number.isNaN(Date.parse(preferredDate))) {
      errors.push("Enter a valid preferred date.")
    } else if (preferredDate < yesterday) {
      errors.push("Preferred date can't be in the past.")
    }
  }

  if (errors.length) {
    return NextResponse.json({ error: errors.join(" ") }, { status: 400 })
  }

  // ── Resolve the shop server-side (never trust the posted id/name) ──
  // Also tells us whether the listing is claimed: claimed shops get the lead
  // forwarded to their owner directly (the free-claim promise).
  let dbShop: {
    id: string
    name: string
    slug: string
    owner_email: string | null
    claimed_at: string | null
    phone: string | null
    website: string | null
    listing_tier: string | null
    verified_expires_at: string | null
  } | null = null
  if (shopSlug) {
    try {
      // Admin (service-role) client: owner_email isn't readable through the
      // public RLS policy. The insert below still uses the anon RLS client.
      const admin = createAdminClient()
      // limit(1), not maybeSingle(): a duplicated slug must still resolve to
      // one shop (same stable pick as getShopBySlug) rather than erroring to
      // null and silently skipping the claimed owner.
      const { data, error } = await admin
        .from("shops")
        .select("id,name,slug,owner_email,claimed_at,phone,website,listing_tier,verified_expires_at")
        .eq("slug", shopSlug)
        .eq("status", "active")
        .order("rating", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(1)
      if (error) throw error
      dbShop = data?.[0] ?? null
    } catch (e) {
      log.warn("api/request-fitting", "shop lookup failed — falling back to posted values", { error: e })
    }
  }

  // ── Insert (RLS: anon INSERT only) ──
  // A lead is the asset — never lose one. We try with the shop link first; if
  // the shop_id no longer matches a row (FK violation 23503, e.g. shop removed
  // since page-load), we retry WITHOUT the link so the lead is still captured
  // (shop_name/slug are snapshotted, so it stays readable).
  // Free request, paid passthrough, or held. Decided before the save so the
  // row is stored with the right status.
  const allowance: Allowance = dbShop ? await takeAllowance(dbShop) : { decision: "paid" }
  const held = allowance.decision === "held"

  let leadId: string | null = null
  try {
    // Service-role insert so we get the new row's id back (anon has INSERT
    // but no SELECT, so `returning` would be refused). The route is server-
    // side; nothing here is exposed to the browser.
    const supabase = createAdminClient()
    const row = {
      // The posted id is only a fallback, and only if it's a real UUID —
      // garbage would fail the insert (22P02) and lose the lead.
      shop_id: dbShop?.id ?? (UUID_RE.test(shopId) ? shopId : null),
      shop_slug: dbShop?.slug ?? (shopSlug || null),
      shop_name: dbShop?.name ?? (shopName || null),
      visitor_name: visitorName,
      visitor_email: visitorEmail,
      visitor_phone: visitorPhone || null,
      fitting_type: fittingType || null,
      preferred_date: preferredDate || null,
      preferred_time: preferredTime || null,
      notes: notes || null,
      ...(held ? { status: "held_payment" } : {}),
    }
    const { data, error } = await supabase.from("fitting_requests").insert(row).select("id").single()
    if (error) {
      if (error.code === "23503" && row.shop_id) {
        log.warn("api/request-fitting", "shop_id FK miss — saving lead without link")
        const { data: retryData, error: retryError } = await supabase
          .from("fitting_requests")
          // Unlinked: no shop to hold it for, so it's handled as before.
          .insert({ ...row, shop_id: null, status: "new" })
          .select("id")
          .single()
        if (retryError) throw retryError
        leadId = retryData?.id ?? null
      } else {
        throw error
      }
    } else {
      leadId = data?.id ?? null
    }
  } catch (e) {
    if (dbShop && allowance.decision === "free" && allowance.stamp) {
      await returnAllowance(dbShop.id, allowance.stamp)
    }
    log.error("api/request-fitting", "insert failed", { error: e })
    return NextResponse.json(
      { error: "Something went wrong sending your request. Please try again." },
      { status: 500 },
    )
  }

  // ── Notify (best-effort; never blocks the save). Claimed shop → email goes
  // to the owner with the founder cc'd; otherwise founder-only as before.
  // The outcome is RECORDED: notified_at stays NULL on failure so the daily
  // cron (app/api/cron/daily) retries instead of the lead sitting unseen. ──
  const ownerEmail = !held && dbShop?.claimed_at && dbShop.owner_email ? dbShop.owner_email : null

  // Held: the automatic upgrade email (no golfer details) with the shop's pay
  // link. owner_email → contact_email → admin (to forward). contact_email is
  // read separately so a missing column (029 not applied) can't break the
  // shop lookup above.
  let payLinkSentTo: "shop" | "admin" | "failed" = "failed"
  if (held && dbShop && leadId) {
    let contactEmail: string | null = null
    try {
      const { data } = await createAdminClient()
        .from("shops").select("contact_email").eq("id", dbShop.id).maybeSingle()
      contactEmail = (data as { contact_email?: string | null } | null)?.contact_email ?? null
    } catch (e) {
      log.warn("api/request-fitting", "contact email lookup failed", { error: e })
    }
    const recipient = heldEmailRecipient(
      { owner_email: dbShop.owner_email, contact_email: contactEmail }, NOTIFY_ADMIN_TO,
    )
    const toShop = recipient.via !== "admin"
    const ok = await sendHeldRequestPayLink({
      to: recipient.to,
      toIsAdmin: !toShop,
      leadId,
      shopName: dbShop.name,
      slug: dbShop.slug,
      // One-click link tied to this shop (signed; works for unclaimed shops).
      payUrl: featuredPayUrl(dbShop.id),
    })
    payLinkSentTo = ok ? (toShop ? "shop" : "admin") : "failed"
  }

  let relay: { shopEmail: string | null; verified: boolean } | undefined
  if (dbShop && !ownerEmail && !held) {
    try {
      const known = (await knownShopEmails([dbShop.id])).get(dbShop.id)
      relay = { shopEmail: known?.email ?? null, verified: known?.verified ?? false }
    } catch (e) {
      log.warn("api/request-fitting", "shop email lookup failed", { error: e })
    }
  }
  const notified = await notifyNewFittingRequest({
    relay,
    ...(held ? { held: { payLinkSentTo } } : {}),
    shopName: dbShop?.name ?? (shopName || null),
    shopSlug: dbShop?.slug ?? (shopSlug || null),
    ownerEmail,
    visitorName,
    visitorEmail,
    visitorPhone,
    fittingType,
    preferredDate,
    preferredTime,
    notes,
  })
  if (leadId) {
    await createAdminClient()
      .from("fitting_requests")
      .update({
        notify_attempts: 1,
        ...(notified ? { notified_at: new Date().toISOString() } : {}),
        // Claimed shop: the owner has it, so it never needs relaying.
        ...(notified && ownerEmail ? { owner_forwarded_at: new Date().toISOString() } : {}),
      })
      .eq("id", leadId)
      .then(({ error }) => {
        if (error) log.warn("api/request-fitting", "could not record notification state", { error })
      })
  }

  // ── Tell the golfer what happens next (never blocks or fails the request) ──
  if (leadId && dbShop) {
    try {
      await confirmToGolfer({
        id: leadId,
        visitorEmail,
        shop: {
          id: dbShop.id, name: dbShop.name, slug: dbShop.slug,
          // Held: the owner isn't sent the golfer's details yet, so the golfer
          // gets the existing "we'll pass it on" wording (copy unchanged).
          phone: dbShop.phone, website: dbShop.website, claimed: Boolean(ownerEmail),
        },
      })
    } catch (e) {
      log.error("api/request-fitting", "golfer confirmation failed (lead saved)", { error: e })
    }
  }

  return NextResponse.json({ ok: true })
}
