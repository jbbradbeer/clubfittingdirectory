import crypto from "node:crypto"

/** Constant-time Bearer comparison. False when either side is missing. */
export function bearerMatches(request: Request, secret: string | undefined): boolean {
  if (!secret) return false
  const provided = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim()
  const a = Buffer.from(provided)
  const b = Buffer.from(secret)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
