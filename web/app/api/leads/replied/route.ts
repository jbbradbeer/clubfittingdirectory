import { NextResponse } from "next/server"
import { bearerMatches } from "@/lib/api/bearer-secret"
import { parseJsonBody, invalidBodyResponse } from "@/lib/api/validation"
import { rateLimitOk, rateLimitPeek, clientIp } from "@/lib/rate-limit"
import { markLeadReplied, parseReplyInput } from "@/lib/leads/replied"
import { log } from "@/lib/logger"

/**
 * POST /api/leads/replied
 *
 * Called by the founder's email routine when he replies to a fitting-request
 * thread. Moves a matching lead from 'new' to 'contacted'. Never moves a
 * lead backward; a second call for the same lead is a no-op.
 *
 * SECURITY: Authorization: Bearer $LEADS_WEBHOOK_SECRET. Without the secret
 * the route refuses to run. Failed attempts are rate-limited per IP.
 */

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const secret = process.env.LEADS_WEBHOOK_SECRET
  if (!secret) {
    log.error("api/leads/replied", "LEADS_WEBHOOK_SECRET is not set — refusing to run")
    return NextResponse.json({ error: "Lead reply webhook is not configured." }, { status: 500 })
  }

  const ip = clientIp(request)
  const limitKey = `leads-replied-auth:${ip}`
  if (!rateLimitPeek(limitKey, 20)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 })
  }
  if (!bearerMatches(request, secret)) {
    rateLimitOk(limitKey, 20, 10 * 60 * 1000)
    log.warn("api/leads/replied", "rejected request with bad secret", { ip })
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 })
  }

  const body = await parseJsonBody(request)
  if (!body) return invalidBodyResponse()
  const parsed = parseReplyInput(body)
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }

  const result = await markLeadReplied(parsed.input)
  if (!result.ok) {
    log.warn("api/leads/replied", "could not record reply", { error: result.error })
    return NextResponse.json({ error: result.error }, { status: result.http })
  }

  log.info("api/leads/replied", result.changed ? "lead marked contacted" : "lead already advanced", {
    leadId: result.leadId,
    previousStatus: result.previousStatus,
    status: result.status,
  })
  return NextResponse.json({
    ok: true,
    lead_id: result.leadId,
    previous_status: result.previousStatus,
    status: result.status,
    changed: result.changed,
  })
}
