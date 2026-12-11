import { NextResponse } from "next/server"
import { getStripe, getVerifiedPrice } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/admin"
import { log } from "@/lib/logger"
import { rateLimitOk, clientIp } from "@/lib/rate-limit"
import { str, parseJsonBody, invalidBodyResponse } from "@/lib/api/validation"
import { isPlanKey, type PlanKey } from "@/lib/plans"
import { SITE_URL } from "@/lib/constants"
import { alreadyFeaturedMessage, verifyFeaturedToken } from "@/lib/featured-link"

/**
 * Checkout for the one-click Featured pay link (held-request upgrade email).
 * POST /api/checkout/link { token, plan? } → { url }
 *
 * The shop comes ONLY from the signed token (lib/featured-link.ts); a forged
 * or edited token is rejected and the browser can't name a shop. Unlike
 * /api/checkout this does not require the listing to be claimed: paying
 * activates Featured for that shop (and releases its held requests) but never
 * claims the listing or grants owner access. The payer's email is recorded by
 * the webhook; golfer details never go to it.
 */
export async function POST(request: Request) {
  if (!rateLimitOk(`checkout-link:${clientIp(request)}`, 8, 10 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests. Please try again in a few minutes." }, { status: 429 })
  }
  const body = await parseJsonBody(request)
  if (!body) return invalidBodyResponse()

  const token = str(body.token, 120)
  const shopId = verifyFeaturedToken(token)
  if (!shopId) return NextResponse.json({ error: "This link isn't valid. Please use the link from our email." }, { status: 400 })
  const plan: PlanKey = isPlanKey(body.plan) ? body.plan : "annual"

  try {
    const price = await getVerifiedPrice(plan)
    if (!price) {
      log.error("api/checkout/link", "Stripe price env unset or has no active price", { plan })
      return NextResponse.json({ error: "Payments aren't configured yet. Please reply to our email instead." }, { status: 500 })
    }

    const { data: shop, error } = await createAdminClient()
      .from("shops")
      .select("id, slug, status, listing_tier, verified_expires_at, verified_plan")
      .eq("id", shopId)
      .eq("status", "active")
      .maybeSingle()
    if (error || !shop) return NextResponse.json({ error: "Shop not found." }, { status: 400 })

    const blocked = alreadyFeaturedMessage(shop)
    if (blocked) return NextResponse.json({ error: blocked }, { status: 400 })

    const origin = process.env.NODE_ENV === "development" ? new URL(request.url).origin : SITE_URL
    const meta = { shop_id: shop.id, shop_slug: shop.slug, plan, via: "pay_link" }
    const session = await getStripe().checkout.sessions.create({
      mode: price.recurring ? "subscription" : "payment",
      line_items: [{ price: price.id, quantity: 1 }],
      // No customer_email prefill: whoever pays types their own address.
      client_reference_id: shop.id,
      metadata: meta,
      ...(price.recurring ? { subscription_data: { metadata: meta } } : {}),
      success_url: `${origin}/onboard/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/onboard/featured/${token}`,
    })
    log.info("api/checkout/link", "session created", { slug: shop.slug, plan, session: session.id })
    return NextResponse.json({ url: session.url })
  } catch (e) {
    log.error("api/checkout/link", "session creation failed", { error: e })
    return NextResponse.json({ error: "Something went wrong starting the payment. Please try again." }, { status: 500 })
  }
}
