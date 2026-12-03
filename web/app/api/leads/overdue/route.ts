import { NextResponse } from "next/server"
import { bearerMatches } from "@/lib/api/bearer-secret"
import { rateLimitOk, rateLimitPeek, clientIp } from "@/lib/rate-limit"
import { listOverdueLeads } from "@/lib/leads/replied"
import { log } from "@/lib/logger"

/**
 * GET /api/leads/overdue
 *
 * Leads still in 'new' more than 24 hours after they arrived. For the
 * founder's email routine to nudge him; it never sends mail itself.
 *
 * SECURITY: same Bearer $LEADS_WEBHOOK_SECRET as POST /api/leads/replied.
 */

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const secret = process.env.LEADS_WEBHOOK_SECRET
  if (!secret) {
    log.error("api/leads/overdue", "LEADS_WEBHOOK_SECRET is not set — refusing to run")
    return NextResponse.json({ error: "Lead reply webhook is not configured." }, { status: 500 })
  }

  const ip = clientIp(request)
  const limitKey = `leads-overdue-auth:${ip}`
  if (!rateLimitPeek(limitKey, 20)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 })
  }
  if (!bearerMatches(request, secret)) {
    rateLimitOk(limitKey, 20, 10 * 60 * 1000)
    log.warn("api/leads/overdue", "rejected request with bad secret", { ip })
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 })
  }

  const { leads, error } = await listOverdueLeads()
  if (error) {
    log.error("api/leads/overdue", "lookup failed", { error })
    return NextResponse.json({ error: "Could not list overdue leads." }, { status: 500 })
  }
  return NextResponse.json({ ok: true, count: leads.length, overdue: leads })
}
