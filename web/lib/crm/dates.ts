/** Dates for the admin CRM. Everything is shown in America/New_York. */

const ET = "America/New_York"
const DAY_MS = 24 * 60 * 60 * 1000

const isDateOnly = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)

/** Date-only values (YYYY-MM-DD) are formatted without a timezone shift. */
export function fmtDay(d: string | null): string {
  if (!d) return "—"
  const [y, m, day] = d.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  })
}

export function fmtTs(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: ET,
  })
}

/** The calendar day in New York, as YYYY-MM-DD. */
export function dayET(at: Date | string): string {
  return new Date(at).toLocaleDateString("en-CA", { timeZone: ET })
}

/**
 * A comparable ISO instant for a timestamp or a date-only column. Date-only
 * values become 05:00 UTC: midnight or 1 AM in New York, so they land on the
 * right day there and don't sort after things that happened later that day.
 */
export function toInstant(value: string): string {
  return new Date(isDateOnly(value) ? `${value}T05:00:00Z` : value).toISOString()
}

/** Latest of several timestamps/dates, ignoring empty ones. */
export function latest(values: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const v of values) {
    if (!v) continue
    const at = toInstant(v)
    if (!best || at > best) best = at
  }
  return best
}

export function daysSince(iso: string, now: Date): number {
  return (now.getTime() - new Date(iso).getTime()) / DAY_MS
}

/** Whole calendar days from today (New York) to a YYYY-MM-DD date; null if it isn't one. */
export function daysUntil(date: string | null, now: Date): number | null {
  if (!date || !isDateOnly(date)) return null
  const diff = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dayET(now)}T00:00:00Z`)
  return Number.isNaN(diff) ? null : Math.round(diff / DAY_MS)
}
