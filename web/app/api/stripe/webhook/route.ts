import { NextResponse } from "next/server"
import type Stripe from "stripe"
import { getStripe } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/admin"
import { activateFeaturedShop, lapseFeaturedShop } from "@/lib/verified"
import { sendPaymentReceivedEmail } from "@/lib/email"
import { releaseHeldSafely } from "@/lib/leads/held"
import { recordFeaturedPayer } from "@/lib/leads/payer"
import { isPlanKey, type PlanKey } from "@/lib/plans"
import { log } from "@/lib/logger"

/**
 * Stripe webhook — the automation that replaces the manual activation runbook.
 * POST /api/stripe/webhook
 *
 * On checkout.session.completed (paid): record the payment in shop_payments,
 * activate/extend the Featured tier, and send the welcome email (founder
 * cc'd = payment alert).
 *
 * On invoice.paid with billing_reason "subscription_cycle" (only fires when
 * the configured Stripe price is recurring): a renewal auto-charge — record
 * it and extend the badge one billing interval (month or year, from the plan
 * in the subscription metadata). The first subscription invoice
 * (billing_reason "subscription_create") is skipped; the session handler
 * covers it.
 *
 * SECURITY: every request must carry a valid Stripe signature over the RAW
 * request body (STRIPE_WEBHOOK_SECRET). No rate limiting — only
 * Stripe-signed requests get past the check.
 *
 * IDEMPOTENCY: shop_payments.stripe_session_id is UNIQUE. The insert runs
 * BEFORE activation; a replayed event hits the unique constraint and returns
 * 200 without touching the shop, so an expiry can never be double-extended.
 *
 * HELD REQUESTS: after activation (and on duplicate deliveries, in case the
 * first run died before finishing) the shop's held fitting requests are
 * released to the owner (lib/leads/held.ts). That step is idempotent on its
 * own and never fails the webhook; the daily cron is the backstop.
 */

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) {
    log.error("api/stripe-webhook", "STRIPE_WEBHOOK_SECRET not set")
    return NextResponse.json({ error: "Webhook not configured." }, { status: 500 })
  }

  // Raw body is required for signature verification — never JSON-parse first.
  const rawBody = await request.text()
  const signature = request.headers.get("stripe-signature")
  if (!signature) {
    return NextResponse.json({ error: "Missing signature." }, { status: 400 })
  }

  let event: Stripe.Event
  try {
    event = await getStripe().webhooks.constructEventAsync(rawBody, signature, secret)
  } catch (e) {
    log.warn("api/stripe-webhook", "signature verification failed", { error: e })
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 })
  }

  // Subscription renewal auto-charges (recurring price only).
  if (event.type === "invoice.paid") {
    return handleRenewalInvoice(event.data.object as Stripe.Invoice)
  }

  // Subscription ended (owner cancelled, or Stripe gave up after failed
  // retries): take the paid placement off right away instead of waiting for
  // the daily expiry sweep. Nothing to double-apply — lapse is idempotent.
  if (event.type === "customer.subscription.deleted") {
    return handleSubscriptionDeleted(event.data.object as Stripe.Subscription)
  }

  // A failed renewal charge is NOT a lapse: Stripe's smart retries run for
  // days and usually recover. The badge already has verified_expires_at as its
  // hard stop, and the daily sweep enforces it. We only log so the founder can
  // reach out before the subscription cancels.
  if (event.type === "invoice.payment_failed") {
    const invoice = event.data.object as Stripe.Invoice
    log.warn("api/stripe-webhook", "renewal payment failed — Stripe will retry", {
      invoice: invoice.id,
      shopSlug: invoice.parent?.subscription_details?.metadata?.shop_slug ?? null,
      customerEmail: invoice.customer_email ?? null,
      attempt: invoice.attempt_count,
    })
    return NextResponse.json({ received: true })
  }

  // Everything except a completed, paid checkout is acknowledged and ignored.
  if (event.type !== "checkout.session.completed") {
    return NextResponse.json({ received: true })
  }

  const session = event.data.object as Stripe.Checkout.Session
  if (session.payment_status !== "paid") {
    log.info("api/stripe-webhook", "session completed but not paid — ignoring", {
      session: session.id,
      paymentStatus: session.payment_status,
    })
    return NextResponse.json({ received: true })
  }

  const shopId = session.metadata?.shop_id
  const shopSlug = session.metadata?.shop_slug
  // Sessions created before the plan split carry no plan → annual (correct
  // for every pre-split customer).
  const rawPlan = session.metadata?.plan
  const plan: PlanKey = isPlanKey(rawPlan) ? rawPlan : "annual"
  if (!shopId || !shopSlug) {
    // A session we didn't create (or created without metadata) — log loudly;
    // returning 200 stops Stripe from retrying something we can't handle.
    log.error("api/stripe-webhook", "paid session missing shop metadata", {
      session: session.id,
    })
    return NextResponse.json({ received: true })
  }

  try {
    const supabase = createAdminClient()

    // Idempotency gate: insert the payment row first. "23505" = unique
    // violation → this event was already processed.
    const { error: insertErr } = await supabase.from("shop_payments").insert({
      shop_id: shopId,
      stripe_session_id: session.id,
      stripe_payment_intent:
        typeof session.payment_intent === "string" ? session.payment_intent : null,
      amount_total: session.amount_total,
      customer_email: session.customer_details?.email ?? null,
    })
    if (insertErr) {
      if (insertErr.code === "23505") {
        log.info("api/stripe-webhook", "duplicate event — already processed", {
          session: session.id,
        })
        await releaseHeldSafely(shopId)
        return NextResponse.json({ received: true })
      }
      throw insertErr
    }

    const slug = await activateOrReleaseGate(supabase, session.id, shopSlug, plan)
    log.info("api/stripe-webhook", "payment processed, badge activated", {
      slug,
      plan,
      session: session.id,
      amount: session.amount_total,
    })

    // Record who paid (for admin review only), then deliver anything held
    // since the free request was used. Golfer details go to the shop's
    // on-file address, never to this payer email.
    await recordFeaturedPayer(shopId, session.customer_details?.email)
    await releaseHeldSafely(shopId)

    // Best-effort welcome email (founder cc = payment alert). Never fails the
    // webhook — the payment row + activation are already committed.
    const ownerEmail = session.customer_details?.email
    if (ownerEmail) {
      const { data: shop } = await supabase
        .from("shops")
        .select("name")
        .eq("slug", slug)
        .single()
      await sendPaymentReceivedEmail({
        shopName: shop?.name ?? slug,
        slug,
        ownerEmail,
      })
    }

    return NextResponse.json({ received: true })
  } catch (e) {
    // 500 → Stripe retries with backoff; the idempotency gate makes the retry safe.
    log.error("api/stripe-webhook", "processing failed", { error: e, session: session.id })
    return NextResponse.json({ error: "Processing failed." }, { status: 500 })
  }
}

/* Activation runs after the idempotency row is committed. If it fails, delete
   that row before rethrowing so Stripe's retry re-runs activation instead of
   short-circuiting on 23505 (which would leave a paid shop un-Featured). */
async function activateOrReleaseGate(
  supabase: ReturnType<typeof createAdminClient>,
  gateId: string,
  shopSlug: string,
  plan: PlanKey
) {
  try {
    return await activateFeaturedShop(shopSlug, plan)
  } catch (e) {
    const { error: delErr } = await supabase
      .from("shop_payments")
      .delete()
      .eq("stripe_session_id", gateId)
    if (delErr) {
      log.error("api/stripe-webhook", "activation failed AND gate release failed — manual fix needed", {
        gateId,
        shopSlug,
        error: delErr,
      })
    }
    throw e
  }
}

/* ── Renewal auto-charge (subscription mode only) ──
   The shop is identified by the subscription metadata set at checkout
   (subscription_data.metadata), snapshotted onto the invoice. Idempotency
   reuses shop_payments.stripe_session_id with the invoice id. */
async function handleRenewalInvoice(invoice: Stripe.Invoice) {
  // First subscription invoice is covered by checkout.session.completed.
  if (invoice.billing_reason !== "subscription_cycle") {
    return NextResponse.json({ received: true })
  }

  const meta = invoice.parent?.subscription_details?.metadata
  const shopId = meta?.shop_id
  const shopSlug = meta?.shop_slug
  // Pre-split subscriptions carry no plan metadata → annual.
  const rawPlan = meta?.plan
  const plan: PlanKey = isPlanKey(rawPlan) ? rawPlan : "annual"
  if (!shopId || !shopSlug || !invoice.id) {
    log.error("api/stripe-webhook", "renewal invoice missing shop metadata", {
      invoice: invoice.id,
    })
    return NextResponse.json({ received: true })
  }

  try {
    const supabase = createAdminClient()
    const { error: insertErr } = await supabase.from("shop_payments").insert({
      shop_id: shopId,
      stripe_session_id: invoice.id, // idempotency key (same UNIQUE column)
      stripe_payment_intent: null,
      amount_total: invoice.amount_paid,
      customer_email: invoice.customer_email ?? null,
    })
    if (insertErr) {
      if (insertErr.code === "23505") {
        log.info("api/stripe-webhook", "duplicate renewal invoice — already processed", {
          invoice: invoice.id,
        })
        await releaseHeldSafely(shopId)
        return NextResponse.json({ received: true })
      }
      throw insertErr
    }

    const slug = await activateOrReleaseGate(supabase, invoice.id, shopSlug, plan)
    log.info("api/stripe-webhook", "renewal processed, badge extended", {
      slug,
      plan,
      invoice: invoice.id,
      amount: invoice.amount_paid,
    })
    await releaseHeldSafely(shopId)
    return NextResponse.json({ received: true })
  } catch (e) {
    log.error("api/stripe-webhook", "renewal processing failed", {
      error: e,
      invoice: invoice.id,
    })
    return NextResponse.json({ error: "Processing failed." }, { status: 500 })
  }
}

/* ── Subscription cancelled/ended ──
   The shop is identified by the subscription metadata set at checkout
   (subscription_data.metadata). One-time annual payments have no subscription,
   so they never reach here — the daily expiry sweep ends those. */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const shopSlug = subscription.metadata?.shop_slug
  if (!shopSlug) {
    log.error("api/stripe-webhook", "subscription.deleted missing shop metadata", {
      subscription: subscription.id,
    })
    return NextResponse.json({ received: true })
  }

  try {
    const changed = await lapseFeaturedShop(shopSlug, "stripe_cancelled")
    log.info("api/stripe-webhook", "subscription ended — featured lapsed", {
      slug: shopSlug,
      subscription: subscription.id,
      changed,
    })
    return NextResponse.json({ received: true })
  } catch (e) {
    log.error("api/stripe-webhook", "lapse on subscription.deleted failed", {
      error: e,
      subscription: subscription.id,
    })
    return NextResponse.json({ error: "Processing failed." }, { status: 500 })
  }
}
