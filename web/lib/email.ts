import { Resend } from "resend"
import { guardRecipients, NOTIFY_ADMIN_TO } from "@/lib/email-guard"
import { log } from "@/lib/logger"
import { CAL_FOUNDING_CALL_URL, SITE_URL } from "@/lib/constants"
import { FEATURED_PERKS } from "@/lib/plans"
import type { ShopMessage } from "@/lib/leads/message"

/**
 * Transactional email via Resend.
 *
 * SECURITY / ENV: RESEND_API_KEY is a server-only env var (never NEXT_PUBLIC_).
 * Until it is set, sending is skipped silently — the booking flow still saves
 * every request to the database, so no lead is ever lost. Add the key locally
 * (web/.env.local) and in Vercel → Settings → Environment Variables, then redeploy.
 *
 * FROM: defaults to Resend's shared testing sender (onboarding@resend.dev), which
 * only delivers to the Resend account owner's address — perfect for the concierge
 * MVP where leads go to the founder. Once a domain is verified in Resend, set
 * BOOKING_FROM_EMAIL to a branded address (e.g. bookings@clubfittingdirectory.com).
 * TO: BOOKING_NOTIFY_EMAIL, defaulting to the founder's inbox.
 */

const FROM = process.env.BOOKING_FROM_EMAIL || "Club Fitting Directory <onboarding@resend.dev>"
const NOTIFY_TO = NOTIFY_ADMIN_TO

/* Every send goes through here. Outside production, guardRecipients sends
   it to the admin address instead of the shop/owner/golfer (lib/email-guard.ts). */
function mailer(apiKey: string) {
  const resend = new Resend(apiKey)
  return {
    emails: {
      send: (
        payload: Parameters<Resend["emails"]["send"]>[0],
        options?: Parameters<Resend["emails"]["send"]>[1],
      ) => resend.emails.send(guardRecipients(payload, NOTIFY_TO), options),
    },
  }
}

export type FittingLead = {
  shopName: string | null
  shopSlug: string | null
  /** Claimed shop's owner email — when set, the lead goes to the shop with the founder cc'd. */
  ownerEmail?: string | null
  visitorName: string
  visitorEmail: string
  visitorPhone?: string | null
  fittingType?: string | null
  preferredDate?: string | null
  preferredTime?: string | null
  notes?: string | null
  /** Unclaimed shops: what we know about reaching them (founder alert only). */
  relay?: { shopEmail: string | null; verified: boolean }
  /** The shop has used its one free request and isn't paid Featured: the
   *  request is held. Goes to the founder only, flagged, never to the owner. */
  held?: { payLinkSentTo: "shop" | "admin" | "failed" }
  /** A held request just released by payment. via = where the details went
   *  (owner_email, contact_email, or the admin to forward). */
  released?: { via: "owner" | "contact" | "admin" }
}

/* Escape user-typed text before embedding it in email HTML, so a visitor
   can't inject markup/scripts into the notification email. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function row(label: string, value?: string | null): string {
  if (!value) return ""
  return `<tr><td style="padding:4px 12px 4px 0;color:#6b6b6b;font-size:13px;">${label}</td><td style="padding:4px 0;color:#0a0a0a;font-size:14px;font-weight:600;">${escapeHtml(value)}</td></tr>`
}

/**
 * Email the founder a new fitting lead. Returns true if sent, false if skipped
 * or failed — callers should treat this as best-effort and never block on it.
 */
export async function notifyNewFittingRequest(lead: FittingLead): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping lead notification (lead was still saved)")
    return false
  }

  const shopLine = lead.shopName || "a shop"
  // A held request never reaches the owner, whatever the caller passed.
  const ownerTo = lead.held ? null : lead.ownerEmail || null
  const releasedToAdmin = lead.released?.via === "admin"
  // shopSlug is visitor-supplied: only build the link from a strictly valid
  // slug so a crafted value can't inject markup/links into this email.
  const safeSlug = lead.shopSlug && /^[a-z0-9-]+$/.test(lead.shopSlug) ? lead.shopSlug : null
  const listingUrl = safeSlug
    ? `https://clubfittingdirectory.com/listing/${safeSlug}`
    : null

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      ${lead.held ? `<p style="font-size:14px;font-weight:700;color:#ffffff;background:#b45309;padding:8px 12px;border-radius:8px;margin:0 0 12px;">HELD: shop has used its free request</p>` : ""}
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">New fitting request</p>
      <p style="font-size:14px;color:#6b6b6b;margin:0 0 16px;">for <strong>${escapeHtml(shopLine)}</strong></p>
      <table style="border-collapse:collapse;width:100%;">
        ${row("Golfer", lead.visitorName)}
        ${row("Email", lead.visitorEmail)}
        ${row("Phone", lead.visitorPhone)}
        ${row("Fitting type", lead.fittingType)}
        ${row("Preferred date", lead.preferredDate)}
        ${row("Preferred time", lead.preferredTime)}
        ${row("Notes", lead.notes)}
      </table>
      ${listingUrl ? `<p style="margin-top:16px;font-size:13px;"><a href="${escapeHtml(listingUrl)}" style="color:#1B4332;">View the shop listing →</a></p>` : ""}
      ${lead.held ? `<p style="font-size:14px;color:#0a0a0a;line-height:1.6;">${heldNote(lead.held.payLinkSentTo)}</p>` : ""}
      <p style="margin-top:20px;font-size:12px;color:#9b9b9b;">${
        ownerTo
          ? "This golfer found you on Club Fitting Directory — just hit reply to reach them directly."
          : releasedToAdmin
            ? "The shop paid for Featured but has no email on file. Forward these details to the shop."
          : lead.held
            ? "The shop has NOT been given the golfer's details. Don't relay them until the shop pays: payment releases this request automatically."
            : "The shop has NOT been told yet: this listing is unclaimed."
      }</p>
      ${
        ownerTo || lead.held || releasedToAdmin
          ? ""
          : `<p style="font-size:14px;color:#0a0a0a;line-height:1.6;">${
              lead.relay?.shopEmail
                ? `Shop email on file: <strong>${escapeHtml(lead.relay.shopEmail)}</strong> (${lead.relay.verified ? "verified" : "not verified"}).`
                : "No shop email on file. Call the shop, or look up an address."
            }</p>
      <p><a href="${SITE_URL}/admin/leads?status=waiting" style="display:inline-block;background:#1B4332;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">Review and send</a></p>`
      }
    </div>`

  try {
    const resend = mailer(apiKey)
    // Claimed shop: the lead goes straight to the owner (the free-claim
    // promise), with the founder cc'd for visibility. Unclaimed: founder-only.
    const { error } = await resend.emails.send({
      from: FROM,
      to: ownerTo || NOTIFY_TO,
      ...(ownerTo ? { cc: NOTIFY_TO } : {}),
      replyTo: lead.visitorEmail,
      subject: `${lead.held ? "HELD — " : releasedToAdmin ? "Forward to shop — " : ""}New fitting request — ${shopLine}`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send fitting lead notification", { error: e })
    return false
  }
}

function heldNote(to: "shop" | "admin" | "failed"): string {
  if (to === "shop") return "The shop's owner was emailed that a request is waiting, with a Featured payment link (no golfer details)."
  if (to === "admin") return "The shop has no email on file, so the payment-link email came to you. Forward it to the shop."
  return "The payment-link email didn't send. Send the shop its Featured link from the admin."
}

/**
 * Confirm a shop claim to the claimant and invite them to book the founding
 * partner intro call. The founder is cc'd, which doubles as the new-claim
 * alert. Best-effort like the lead email: the claim row is already saved, so
 * a send failure must never fail the request.
 */
export async function sendClaimConfirmation(claim: {
  shopName: string
  claimantName: string
  claimantEmail: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping claim confirmation (claim was still saved)")
    return false
  }

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">We got your claim</p>
      <p style="font-size:14px;color:#6b6b6b;margin:0 0 16px;">for <strong>${escapeHtml(claim.shopName)}</strong></p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 16px;">
        Hi ${escapeHtml(claim.claimantName)} — thanks for claiming your listing on
        Club Fitting Directory. We verify every claim by hand, usually within a
        day or two. Once approved, the free Verified badge goes live on your
        listing. Your first golfer fitting request is free and comes to this
        email address; after that, requests need Featured ($49/mo or $499/yr).
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 20px;">
        Want to skip the queue? Grab 15 minutes with the founder — we'll verify
        you on the call and fix anything on your listing while we talk.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${CAL_FOUNDING_CALL_URL}" style="display:inline-block;background:#1B4332;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">Begin verification on a call →</a>
      </p>
      <p style="font-size:12px;color:#9b9b9b;">Or just reply to this email — it reaches us directly.</p>
      <p style="font-size:14px;color:#0a0a0a;margin:16px 0 0;">JB</p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: claim.claimantEmail,
      cc: NOTIFY_TO,
      replyTo: NOTIFY_TO,
      subject: `Claim received — ${claim.shopName}`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send claim confirmation", { error: e })
    return false
  }
}

/* Only build listing/pay links from strictly valid slugs so a crafted value
   can never inject markup into an email. */
const SLUG_RE = /^[a-z0-9-]+$/

/**
 * Sent automatically when the founder approves a claim (admin approveClaim).
 * Two jobs: confirm the free part is live (the Verified badge + leads now
 * forward to the owner), and pitch Featured while interest is at its peak —
 * perks + a payment-page link, which works immediately because /onboard/pay
 * is gated on claimed_at.
 */
export async function sendClaimApprovedEmail(args: {
  shopName: string
  slug: string
  ownerEmail: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping claim approved email")
    return false
  }
  if (!SLUG_RE.test(args.slug)) {
    log.error("email", "refusing claim approved email: invalid slug", { slug: args.slug })
    return false
  }

  const payUrl = `${SITE_URL}/onboard/pay/${args.slug}`
  const listingUrl = `${SITE_URL}/listing/${args.slug}`
  const perksHtml = FEATURED_PERKS.map(
    (p) => `<li style="margin:0 0 8px;">${escapeHtml(p.short)}</li>`,
  ).join("")

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">
        You're Verified — ${escapeHtml(args.shopName)} is yours
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:16px 0;">
        Your claim is approved. The green Verified badge is now live on
        <a href="${listingUrl}" style="color:#1B4332;">your listing</a> — free,
        permanently. Your first golfer fitting request is free and comes to
        this inbox. After that, requests need Featured ($49/mo or $499/yr).
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 8px;">
        <strong>Featured keeps the requests coming</strong> and adds more:
      </p>
      <ul style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 16px;padding-left:20px;">
        ${perksHtml}
      </ul>
      <p style="margin:0 0 8px;">
        <a href="${payUrl}" style="display:inline-block;background:#1B4332;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">
          Go Featured — $49/mo or $499/yr →
        </a>
      </p>
      <p style="font-size:12px;color:#9b9b9b;margin:0 0 16px;">
        Two months free on the annual plan. Secured by Stripe, cancel anytime.
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0;">
        Questions first? Just reply — it reaches me directly.
      </p>
      <p style="font-size:14px;color:#0a0a0a;margin:16px 0 0;">JB</p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.ownerEmail,
      cc: NOTIFY_TO,
      replyTo: NOTIFY_TO,
      subject: `You're Verified — leads from ${args.shopName} now come to you`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send claim approved email", { error: e })
    return false
  }
}

/**
 * Send a claimed shop's owner the payment link for Featured ($49/mo or
 * $499/yr — they pick the plan on the pay page). Triggered by the admin
 * "Send payment link" button — after the claim is approved (and usually
 * after the intro call). With renewal=true the copy shifts to the friendly
 * renewal note from the runbook.
 */
export async function sendPaymentLinkEmail(args: {
  shopName: string
  slug: string
  ownerEmail: string
  renewal?: boolean
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping payment link email")
    return false
  }
  if (!SLUG_RE.test(args.slug)) {
    log.error("email", "refusing payment link email: invalid slug", { slug: args.slug })
    return false
  }

  const payUrl = `${SITE_URL}/onboard/pay/${args.slug}`
  const intro = args.renewal
    ? `Your Featured membership for <strong>${escapeHtml(args.shopName)}</strong> is
       coming up for renewal. Renew and the top placement and Gear Shelf rotation
       carry straight on — $49/month or $499/year, whichever suits. (Your free
       Verified badge is never affected.)`
    : `Your Verified badge is already live, free. Featured is the growth layer:
       within minutes of payment, <strong>${escapeHtml(args.shopName)}</strong>
       moves to the top of its state and city pages, and we start your AI
       search tune-up. $49/month or $499/year (two months free on annual) —
       pick your plan on the payment page.`

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">
        ${args.renewal ? "Time to renew — Featured" : "Go Featured — put your shop at the top"}
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:16px 0;">${intro}</p>
      <p style="margin:0 0 24px;">
        <a href="${payUrl}" style="display:inline-block;background:#1B4332;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">
          ${args.renewal ? "Renew Featured" : "Activate Featured"} →
        </a>
      </p>
      <p style="font-size:12px;color:#9b9b9b;">
        Payment is handled securely by Stripe. Questions? Just reply — it reaches us directly.
      </p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.ownerEmail,
      cc: NOTIFY_TO,
      replyTo: NOTIFY_TO,
      subject: args.renewal
        ? `Renew Featured — ${args.shopName}`
        : `Go Featured — ${args.shopName}`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send payment link email", { error: e })
    return false
  }
}

/**
 * Welcome email after a successful Stripe payment — sent automatically by the
 * webhook. Automates the manual welcome step from
 * tasks/paid-activation-runbook.md; the founder cc doubles as the "payment
 * arrived" alert.
 */
export async function sendPaymentReceivedEmail(args: {
  shopName: string
  slug: string
  ownerEmail: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping payment welcome email")
    return false
  }
  if (!SLUG_RE.test(args.slug)) {
    log.error("email", "refusing payment welcome email: invalid slug", { slug: args.slug })
    return false
  }

  const listingUrl = `${SITE_URL}/listing/${args.slug}`
  const changesUrl = `${SITE_URL}/onboard/request-changes?shop=${args.slug}`

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">
        You're in — Featured
      </p>
      <p style="font-size:14px;color:#6b6b6b;margin:0 0 16px;">
        <strong>${escapeHtml(args.shopName)}</strong> is now Featured on the directory.
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 12px;">
        Payment received — your shop now sits at the top of its state, city, and
        category pages, with the gold Featured tag on
        <a href="${listingUrl}" style="color:#1B4332;">your listing</a>
        (give it a minute; the pages refresh automatically).
      </p>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 8px;">
        Four things to make the most of it:
      </p>
      <ol style="font-size:14px;color:#0a0a0a;line-height:1.7;margin:0 0 16px;padding-left:20px;">
        <li>Reply with your booking link and we'll put it on your profile.</li>
        <li><a href="${changesUrl}" style="color:#1B4332;">Send any corrections</a> (hours, services, photos) and we'll apply them.</li>
        <li>You're in the Gear Shelf rotation in The Tuxedo Collective newsletter (6,600 subscribers) — we'll let you know when your slot runs.</li>
        <li>Add a link to your listing from your website — "Featured on Club Fitting Directory" in the footer works. It helps your profile rank on Google, which sends more golfers through it.</li>
      </ol>
      <p style="font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 16px;">
        As a Featured shop you get every fitting request golfers submit on your
        page, with no limit. We send them to the shop email we have on file; if
        that should change, just reply. — JB
      </p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.ownerEmail,
      cc: NOTIFY_TO,
      replyTo: NOTIFY_TO,
      subject: `You're in — Featured on Club Fitting Directory`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send payment welcome email", { error: e })
    return false
  }
}

/**
 * Founder-only alert for a new listing update request (mirrors
 * notifyNewFittingRequest). The request row is already saved — best-effort.
 */
export async function notifyUpdateRequest(args: {
  shopName: string
  shopSlug: string
  requesterName: string
  requesterEmail: string
  ownerMismatch: boolean
  fields: { label: string; value: string }[]
  message?: string | null
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping update request alert (request was still saved)")
    return false
  }

  const listingUrl = SLUG_RE.test(args.shopSlug)
    ? `${SITE_URL}/listing/${args.shopSlug}`
    : null

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">New listing update request</p>
      <p style="font-size:14px;color:#6b6b6b;margin:0 0 16px;">for <strong>${escapeHtml(args.shopName)}</strong></p>
      ${args.ownerMismatch ? `<p style="font-size:13px;color:#b45309;margin:0 0 12px;">⚠️ Requester email doesn't match the shop's owner email — double-check before applying.</p>` : ""}
      <table style="border-collapse:collapse;width:100%;">
        ${row("From", `${args.requesterName} <${args.requesterEmail}>`)}
        ${args.fields.map((f) => row(f.label, f.value)).join("")}
        ${row("Message", args.message)}
      </table>
      <p style="margin-top:16px;font-size:13px;">
        ${listingUrl ? `<a href="${escapeHtml(listingUrl)}" style="color:#1B4332;">View the listing →</a> · ` : ""}
        <a href="${SITE_URL}/admin/updates" style="color:#1B4332;">Review in admin →</a>
      </p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: NOTIFY_TO,
      replyTo: args.requesterEmail,
      subject: `Listing update request — ${args.shopName}`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send update request alert", { error: e })
    return false
  }
}

/** Founder-only alert for a new "Submit a Shop" entry. Best-effort. */
export async function notifyNewSubmission(args: {
  name: string
  city: string
  stateCode: string
  shopType: string
  website: string
  phone: string
  notes: string
  submitterEmail: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping submission alert (submission was still saved)")
    return false
  }

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 16px;">New shop submission</p>
      <table style="border-collapse:collapse;width:100%;">
        ${row("Shop", args.name)}
        ${row("Location", `${args.city}, ${args.stateCode}`)}
        ${row("Type", args.shopType)}
        ${row("Website", args.website)}
        ${row("Phone", args.phone)}
        ${row("Notes", args.notes)}
        ${row("From", args.submitterEmail)}
      </table>
      <p style="margin-top:16px;font-size:13px;"><a href="${SITE_URL}/admin/submissions?status=new" style="color:#1B4332;">Review in admin →</a></p>
    </div>`

  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: NOTIFY_TO,
      replyTo: args.submitterEmail,
      subject: `New shop submission — ${args.name}`.replace(/[\r\n]+/g, " "),
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send submission alert", { error: e })
    return false
  }
}

/* ── Golfer request relay (lib/leads/relay.ts is the only caller) ── */

async function deliver(
  what: string,
  payload: { to: string; subject: string; html: string; text?: string },
  idempotencyKey?: string,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", `RESEND_API_KEY not set — skipping ${what}`)
    return false
  }
  try {
    const { error } = await mailer(apiKey).emails.send(
      { from: FROM, replyTo: NOTIFY_TO, ...payload },
      idempotencyKey ? { idempotencyKey } : undefined,
    )
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", `failed to send ${what}`, { error: e })
    return false
  }
}

const P = "font-size:14px;color:#0a0a0a;line-height:1.6;margin:0 0 16px;"
const WRAP = "font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;"
const BUTTON = "display:inline-block;background:#1B4332;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;"

/** The request, without golfer contact details, to an unverified shop. Replies
 *  reach the founder. Renders exactly what the admin preview showed. */
export async function sendShopRequest(args: {
  to: string
  leadId: string
  message: ShopMessage
}): Promise<boolean> {
  const m = args.message
  const html = `
    <div style="${WRAP}">
      <p style="${P}">${escapeHtml(m.intro)}</p>
      <table style="border-collapse:collapse;width:100%;margin:0 0 16px;">
        ${m.details.map((d) => row(d.label, d.value)).join("")}
      </table>
      <p style="${P}">${escapeHtml(m.reply)}</p>
      <p style="${P}">${escapeHtml(m.claim)}</p>
      <p style="margin:0 0 24px;"><a href="${escapeHtml(m.claimUrl)}" style="${BUTTON}">Claim your listing</a></p>
      <p style="font-size:12px;color:#6b6b6b;line-height:1.5;">${escapeHtml(m.footer)}</p>
    </div>`
  const text = [
    m.intro, "", ...m.details.map((d) => `${d.label}: ${d.value}`), "", m.reply, "", m.claim, m.claimUrl, "", m.footer,
  ].join("\n")
  // Same request + same address can't be delivered twice, even if a timeout
  // made the first attempt look like a failure.
  const key = `lead-shop-${args.leadId}-${args.to.toLowerCase()}`.slice(0, 256)
  return deliver("shop request", { to: args.to, subject: m.subject, html, text }, key)
}

/** Tells the golfer what happens next. Contains nothing they typed. */
export async function sendGolferConfirmation(args: {
  to: string
  shopName: string
  shopSlug: string
  shopPhone: string | null
  shopWebsite: string | null
  claimed: boolean
}): Promise<boolean> {
  const listing = SLUG_RE.test(args.shopSlug) ? `${SITE_URL}/listing/${args.shopSlug}` : SITE_URL
  const next = args.claimed
    ? "We're sending your request and contact details to the shop's owner, who can reply to you directly."
    : "We'll pass your request on to the shop. The shop hasn't joined our directory yet, so we won't give them your contact details unless we verify its owner or you tell us it's OK."
  const html = `
    <div style="${WRAP}">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 16px;">We got your fitting request</p>
      <p style="${P}">for <strong>${escapeHtml(args.shopName)}</strong>. This isn't a confirmed appointment yet.</p>
      <p style="${P}">${next}</p>
      <p style="${P}">Don't want to wait? Contact the shop directly:</p>
      <table style="border-collapse:collapse;width:100%;margin:0 0 16px;">
        ${row("Phone", args.shopPhone)}
        ${row("Website", args.shopWebsite)}
        ${row("Listing", listing)}
      </table>
      <p style="${P}">If you don't hear back within 3 business days, reply to this email and we'll help.</p>
      <p style="font-size:12px;color:#6b6b6b;">Didn't make this request? You can ignore this email.</p>
    </div>`
  return deliver("golfer confirmation", {
    to: args.to,
    subject: `We got your fitting request for ${args.shopName}`.replace(/[\r\n]+/g, " "),
    html,
  })
}

/** One daily summary to the founder of requests that need a nudge. */
export async function sendLeadReminders(
  leads: { shopName: string | null; createdAt: string; kind: "unsent" | "quiet" }[],
): Promise<boolean> {
  const item = (l: (typeof leads)[number]) => `<li>${escapeHtml(l.shopName || "Unknown shop")}, asked ${l.createdAt.slice(0, 10)}</li>`
  const block = (title: string, kind: "unsent" | "quiet") => {
    const some = leads.filter((l) => l.kind === kind)
    return some.length ? `<p style="${P}"><strong>${title}</strong></p><ul>${some.map(item).join("")}</ul>` : ""
  }
  return deliver("lead reminders", {
    to: NOTIFY_TO,
    subject: `${leads.length} golfer request${leads.length === 1 ? "" : "s"} waiting`,
    html: `
    <div style="${WRAP}">
      ${block("The shop hasn't been told", "unsent")}
      ${block("Sent to the shop, no result recorded", "quiet")}
      <p><a href="${SITE_URL}/admin/leads?status=waiting" style="${BUTTON}">Open requests</a></p>
    </div>`,
  })
}

/* ── Owner portal ─────────────────────────────────────────── */

/** Magic sign-in link for the owner portal. Sent to the address the owner typed
 *  (only ever matches a claimed shop's owner_email — checked by the caller). */
export async function sendPortalMagicLink(args: {
  email: string
  magicLink: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping portal magic link")
    return false
  }
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 12px;">Sign in to your shop portal</p>
      <p style="font-size:14px;color:#444;margin:0 0 16px;">
        Click the button below to manage your listing on Club Fitting Directory.
        The link works once and expires in 20 minutes.
      </p>
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(args.magicLink)}"
           style="display:inline-block;background:#1B4332;color:#fff;font-weight:600;font-size:14px;padding:10px 22px;border-radius:999px;text-decoration:none;">
          Open my portal
        </a>
      </p>
      <p style="font-size:12px;color:#8a8a8a;margin:0;">
        Didn't request this? You can ignore this email — nothing changes without the link.
      </p>
    </div>`
  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.email,
      subject: "Your Club Fitting Directory sign-in link",
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send portal magic link", { error: e })
    return false
  }
}

/** Founder alert: a claimed owner submitted a structured edit batch. */
export async function notifyOwnerEditSubmitted(args: {
  shopName: string
  shopSlug: string
  ownerEmail: string
  fieldLabels: string[]
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping owner-edit alert (batch was still saved)")
    return false
  }
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 4px;">Owner edit submitted</p>
      <p style="font-size:14px;color:#6b6b6b;margin:0 0 12px;">
        <strong>${escapeHtml(args.shopName)}</strong> · ${escapeHtml(args.ownerEmail)}
      </p>
      <p style="font-size:14px;color:#444;margin:0 0 16px;">
        Fields changed: ${args.fieldLabels.map(escapeHtml).join(", ") || "(none)"}
      </p>
      <p style="font-size:13px;margin:0;">
        <a href="${SITE_URL}/admin/owner-edits" style="color:#1B4332;">Review in admin →</a>
      </p>
    </div>`
  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: NOTIFY_TO,
      subject: `Owner edit — ${args.shopName}`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send owner-edit alert", { error: e })
    return false
  }
}

/** Owner notification: their approved edits are live on the listing. */
export async function notifyOwnerEditsLive(args: {
  ownerEmail: string
  shopName: string
  shopSlug: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    log.warn("email", "RESEND_API_KEY not set — skipping edits-live email")
    return false
  }
  const listingUrl = SLUG_RE.test(args.shopSlug) ? `${SITE_URL}/listing/${args.shopSlug}` : SITE_URL
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 12px;">Your listing updates are live</p>
      <p style="font-size:14px;color:#444;margin:0 0 16px;">
        The changes you submitted for <strong>${escapeHtml(args.shopName)}</strong> have been
        reviewed and published.
      </p>
      <p style="font-size:13px;margin:0;">
        <a href="${escapeHtml(listingUrl)}" style="color:#1B4332;">See your listing →</a>
      </p>
    </div>`
  try {
    const resend = mailer(apiKey)
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.ownerEmail,
      subject: `Your updates to ${args.shopName} are live`,
      html,
    })
    if (error) throw error
    return true
  } catch (e) {
    log.error("email", "failed to send edits-live email", { error: e })
    return false
  }
}

/* ── One free request per shop (lib/leads/allowance.ts, lib/leads/held.ts) ── */

/** The automatic upgrade email: sent the moment a shop that has used its free
 *  request (and isn't paid Featured) gets another one. Signed JB, with the
 *  shop's Featured payment link. NO golfer name, email, phone or notes.
 *  Recipient (caller decides): owner_email → contact_email → admin to forward. */
export async function sendHeldRequestPayLink(args: {
  to: string
  toIsAdmin: boolean
  leadId: string
  shopName: string
  slug: string
  /** One-click signed pay link (lib/featured-link.ts); falls back to the pay page. */
  payUrl?: string | null
}): Promise<boolean> {
  if (!SLUG_RE.test(args.slug)) {
    log.error("email", "refusing held pay-link email: invalid slug", { slug: args.slug })
    return false
  }
  const payUrl = args.payUrl || `${SITE_URL}/onboard/pay/${args.slug}`
  // BTG's copy (automatic upgrade pitch). No golfer details of any kind.
  const body =
    "A golfer just requested a fitting at your shop through Club Fitting Directory. " +
    "Your first request was free; to see this golfer's details and keep receiving requests, " +
    "upgrade to Featured ($49/mo or $499/yr)"
  const forward = args.toIsAdmin
    ? `<p style="${P}"><strong>No email on file for ${escapeHtml(args.shopName)}.</strong> Forward the note below to the shop.</p><hr style="border:none;border-top:1px solid #e5e5e5;margin:16px 0;">`
    : ""
  const html = `
    <div style="${WRAP}">
      ${forward}
      <p style="${P}">Hi ${escapeHtml(args.shopName)},</p>
      <p style="${P}">${escapeHtml(body)}:</p>
      <p style="margin:0 0 24px;"><a href="${payUrl}" style="${BUTTON}">Upgrade to Featured</a></p>
      <p style="${P}">JB</p>
      <p style="font-size:12px;color:#6b6b6b;line-height:1.5;">Payment is handled securely by Stripe. Questions? Just reply.</p>
    </div>`
  const text = [
    args.toIsAdmin ? `No email on file for ${args.shopName}. Forward this to the shop:\n` : "",
    `Hi ${args.shopName},`,
    "",
    `${body}:`,
    payUrl,
    "",
    "JB",
  ].join("\n")
  return deliver(
    "held request pay link",
    {
      to: args.to,
      subject: `${args.toIsAdmin ? "Forward to shop: " : ""}A golfer requested a fitting at ${args.shopName}`.replace(/[\r\n]+/g, " "),
      html,
      text,
    },
    `held-paylink-${args.leadId}`,
  )
}

/** Founder alert: a payment released a shop's held requests. */
export async function sendHeldReleasedNotice(args: {
  shopName: string
  released: number
  forwarded: number
}): Promise<boolean> {
  const left = args.released - args.forwarded
  const html = `
    <div style="${WRAP}">
      <p style="font-size:18px;font-weight:700;color:#1B4332;margin:0 0 16px;">Held requests released — ${escapeHtml(args.shopName)}</p>
      <p style="${P}">The shop paid for Featured. ${args.released} held request${args.released === 1 ? "" : "s"} released; ${args.forwarded} sent to the owner with the golfer's details.</p>
      ${left > 0 ? `<p style="${P}"><strong>${left} still need sending</strong> (the send failed). They're back in the Fitting Requests tab as new; the daily run retries.</p>` : ""}
      <p><a href="${SITE_URL}/admin/leads" style="${BUTTON}">Open Fitting Requests</a></p>
    </div>`
  return deliver("held release notice", {
    to: NOTIFY_TO,
    subject: `Released ${args.released} held request${args.released === 1 ? "" : "s"} — ${args.shopName}`.replace(/[\r\n]+/g, " "),
    html,
  })
}
