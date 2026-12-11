/**
 * Outside production, no email may reach a real shop, owner or golfer.
 *
 * Previews share the production database and Resend key, so a preview test
 * could otherwise email real people. Only a production deployment
 * (VERCEL_ENV === "production") sends to the real recipients. Everywhere else
 * (Vercel previews, local dev, tests) every message is redirected to the admin
 * address, cc/bcc are dropped, and the subject says who it was meant for.
 */

/** The founder/admin inbox (BOOKING_NOTIFY_EMAIL). */
export const NOTIFY_ADMIN_TO = process.env.BOOKING_NOTIFY_EMAIL || "jamesbradbeer3@gmail.com"

type GuardEnv = { VERCEL_ENV?: string; [key: string]: string | undefined }

type Recipients = string | string[] | undefined

export type GuardablePayload = {
  to: Recipients
  cc?: Recipients
  bcc?: Recipients
  subject?: string
}

export function realSendsAllowed(env: GuardEnv = process.env): boolean {
  return env.VERCEL_ENV === "production"
}

function list(r: Recipients): string[] {
  if (!r) return []
  return Array.isArray(r) ? r : [r]
}

export function guardRecipients<T extends GuardablePayload>(
  payload: T,
  adminTo: string,
  env: GuardEnv = process.env,
): T {
  if (realSendsAllowed(env)) return payload
  const meant = [...list(payload.to), ...list(payload.cc), ...list(payload.bcc)]
  const rest = { ...payload }
  delete rest.cc
  delete rest.bcc
  return {
    ...rest,
    to: adminTo,
    subject: `[${env.VERCEL_ENV ?? "local"} test, meant for: ${meant.join(", ") || "nobody"}] ${payload.subject ?? ""}`,
  }
}
