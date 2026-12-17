import { sanitizeSearchTerm } from "@/lib/supabase/queries/shared"

/**
 * In-memory version of the admin search boxes. Same cleaning as the database
 * searches: sanitizeSearchTerm turns apostrophes into "_", a one-character
 * wildcard, so "Pete’s" finds "Pete's". Returns null when there is nothing
 * worth searching for (under two characters), meaning "don't filter".
 */
export function searchMatcher(
  q: string | undefined,
): ((fields: (string | null | undefined)[]) => boolean) | null {
  const term = sanitizeSearchTerm(q ?? "")
  if (term.length < 2) return null
  const pattern = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/_/g, ".")
  const re = new RegExp(pattern, "i")
  return (fields) => fields.some((f) => typeof f === "string" && re.test(f))
}
