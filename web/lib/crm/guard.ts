/**
 * Outside production, the CRM is read-only.
 *
 * Previews share the production database (see lib/email-guard.ts), so a button
 * clicked on a preview would change live records. Only a production deployment
 * may write, unless CRM_PREVIEW_WRITES=allow is set on purpose.
 */
type GuardEnv = { VERCEL_ENV?: string; CRM_PREVIEW_WRITES?: string; [key: string]: string | undefined }

export const CRM_WRITES_OFF = "Saving is off on previews"

export function crmWritesAllowed(env: GuardEnv = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.CRM_PREVIEW_WRITES === "allow"
}
