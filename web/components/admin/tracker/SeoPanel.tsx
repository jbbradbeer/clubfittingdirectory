import { createAdminClient } from "@/lib/supabase/admin"
import { fmtDay } from "@/lib/crm/dates"
import { Section, TD, TH, TR } from "@/components/admin/tracker/ui"

/**
 * SEO & traffic view of the Tracker tab: organic clicks against the goal,
 * traffic snapshots and search rankings (migration 028_tracker). The weekly
 * SEO check writes both tables; this only reads them. Server Component.
 */

const GOAL_CLICKS = 1000
const GOAL_DATE = "Jun 30, 2027"

interface Snapshot {
  id: string
  captured_on: string
  source: string
  scope: string
  period_start: string
  period_end: string
  clicks: number | null
  impressions: number | null
  avg_position: number | null
  pageviews: number | null
  visitors: number | null
  notes: string | null
}

interface Ranking {
  id: string
  checked_on: string
  keyword: string
  position: number | null
  source: string
  search_volume: number | null
  notes: string | null
}

function monthLabel(d: string): string {
  const [y, m] = d.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "short", year: "2-digit", timeZone: "UTC",
  })
}

const fmtNum = (n: number | null) => (n === null ? "—" : n.toLocaleString())

const SOURCE_LABELS: Record<string, string> = {
  gsc: "Google Search Console",
  bing: "Bing Webmaster",
  vercel: "Vercel Analytics",
  openseo: "OpenSEO",
  serp_google_us_desktop: "Google US desktop SERP",
  gsc_28d: "GSC avg position (28d)",
}

export async function SeoPanel() {
  const supabase = createAdminClient()

  const [snapRes, rankRes] = await Promise.all([
    supabase
      .from("cfd_traffic_snapshots")
      .select("id,captured_on,source,scope,period_start,period_end,clicks,impressions,avg_position,pageviews,visitors,notes")
      .order("period_start", { ascending: true }),
    supabase
      .from("cfd_rankings")
      .select("id,checked_on,keyword,position,source,search_volume,notes")
      .order("checked_on", { ascending: false })
      .order("keyword"),
  ])

  const snapshots = (snapRes.data ?? []) as Snapshot[]
  const rankings = (rankRes.data ?? []) as Ranking[]
  const loadErrors = [snapRes, rankRes]
    .map((r) => r.error?.message)
    .filter(Boolean)

  // ── Goal metric: Google + Bing search clicks per calendar month ──
  const monthly = new Map<string, { google: number | null; bing: number | null; partial: boolean }>()
  for (const s of snapshots) {
    if (s.scope !== "monthly" || (s.source !== "gsc" && s.source !== "bing")) continue
    const key = s.period_start.slice(0, 7)
    const row = monthly.get(key) ?? { google: null, bing: null, partial: false }
    if (s.source === "gsc") row.google = s.clicks
    else row.bing = s.clicks
    const [y, m] = key.split("-").map(Number)
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    if (Number(s.period_end.slice(8, 10)) < lastDay) row.partial = true
    monthly.set(key, row)
  }
  const months = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b))
  const hasBing = months.some(([, r]) => r.bing !== null)
  const maxClicks = Math.max(GOAL_CLICKS, ...months.map(([, r]) => (r.google ?? 0) + (r.bing ?? 0)))

  const otherSnapshots = snapshots
    .filter((s) => !(s.scope === "monthly" && (s.source === "gsc" || s.source === "bing")))
    .sort((a, b) => a.source.localeCompare(b.source) || a.scope.localeCompare(b.scope) || a.period_start.localeCompare(b.period_start))

  const latestCheck = rankings[0]?.checked_on ?? null

  return (
    <div>
      {loadErrors.length > 0 && (
        <p className="mb-6 text-sm text-red-600">
          Some tracker data could not load: {loadErrors.join("; ")} (are the tracker tables present?)
        </p>
      )}

      {/* ── Organic goal chart ── */}
      <Section
        title="Organic search clicks vs goal"
        note={<>Google + Bing search clicks per month. Goal: {GOAL_CLICKS.toLocaleString()} a month by {GOAL_DATE}.
          {!hasBing && " Bing Webmaster Tools isn't connected yet, so Bing clicks aren't counted."}</>}
      >
        {months.length === 0 ? (
          <p className="text-sm text-[var(--color-charcoal-light)]">No monthly snapshots yet.</p>
        ) : (
          <div>
            <div className="relative h-48 flex items-end gap-2 border-b border-[var(--color-border)]">
              <div
                className="absolute left-0 right-0 border-t-2 border-dashed border-[var(--color-gold)]"
                style={{ bottom: `${(GOAL_CLICKS / maxClicks) * 100}%` }}
              >
                <span className="absolute right-0 -top-5 text-xs font-semibold text-[var(--color-gold-ink)]">
                  Goal {GOAL_CLICKS.toLocaleString()}
                </span>
              </div>
              {months.map(([key, r]) => {
                const total = (r.google ?? 0) + (r.bing ?? 0)
                return (
                  <div key={key} className="flex-1 flex flex-col items-center justify-end h-full">
                    <span className="text-xs text-[var(--color-charcoal)] mb-1">{total}</span>
                    <div
                      className="w-full max-w-10 bg-[var(--color-forest)] rounded-t"
                      style={{ height: `${Math.max((total / maxClicks) * 100, 0.5)}%` }}
                      title={`${monthLabel(key)}: Google ${fmtNum(r.google)}, Bing ${fmtNum(r.bing)}`}
                    />
                  </div>
                )
              })}
            </div>
            <div className="flex gap-2 mt-1">
              {months.map(([key, r]) => (
                <span key={key} className="flex-1 text-center text-xs text-[var(--color-charcoal-light)]">
                  {monthLabel(key)}{r.partial ? "*" : ""}
                </span>
              ))}
            </div>
            <table className="mt-5 w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)]">
                  <th className={TH}>Month</th>
                  <th className={TH}>Google clicks</th>
                  <th className={TH}>Bing clicks</th>
                  <th className={TH}>Total</th>
                  <th className={TH}>% of goal</th>
                </tr>
              </thead>
              <tbody>
                {months.map(([key, r]) => {
                  const total = (r.google ?? 0) + (r.bing ?? 0)
                  return (
                    <tr key={key} className={TR}>
                      <td className={TD}>{monthLabel(key)}{r.partial ? " (partial)" : ""}</td>
                      <td className={TD}>{fmtNum(r.google)}</td>
                      <td className={TD}>{r.bing === null ? "not tracked" : fmtNum(r.bing)}</td>
                      <td className={`${TD} font-semibold`}>{total.toLocaleString()}</td>
                      <td className={TD}>{((total / GOAL_CLICKS) * 100).toFixed(1)}%</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="text-xs text-[var(--color-charcoal-light)] mt-2">* partial month</p>
          </div>
        )}
      </Section>

      {/* ── Other traffic snapshots ── */}
      <Section title="Traffic snapshots" note="Every recorded number, by source. Vercel counts all pageviews, not just search.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className={TH}>Source</th>
              <th className={TH}>Scope</th>
              <th className={TH}>Period</th>
              <th className={TH}>Clicks</th>
              <th className={TH}>Impr.</th>
              <th className={TH}>Pageviews</th>
              <th className={TH}>Visitors</th>
              <th className={TH}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {otherSnapshots.map((s) => (
              <tr key={s.id} className={TR}>
                <td className={`${TD} whitespace-nowrap`}>{SOURCE_LABELS[s.source] ?? s.source}</td>
                <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{s.scope.replace("_", " ")}</td>
                <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>
                  {fmtDay(s.period_start)} – {fmtDay(s.period_end)}
                </td>
                <td className={TD}>{fmtNum(s.clicks)}</td>
                <td className={TD}>{fmtNum(s.impressions)}</td>
                <td className={TD}>{fmtNum(s.pageviews)}</td>
                <td className={TD}>{fmtNum(s.visitors)}</td>
                <td className={`${TD} text-xs text-[var(--color-charcoal-light)] max-w-xs`}>{s.notes ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {/* ── Rankings ── */}
      <Section
        title="Search rankings"
        note={latestCheck ? `Latest check ${fmtDay(latestCheck)}. A dash means not found in the positions checked.` : undefined}
      >
        {rankings.length === 0 ? (
          <p className="text-sm text-[var(--color-charcoal-light)]">No ranking checks yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className={TH}>Checked</th>
                <th className={TH}>Keyword</th>
                <th className={TH}>Position</th>
                <th className={TH}>Monthly volume</th>
                <th className={TH}>Source</th>
                <th className={TH}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rankings.map((r) => (
                <tr key={r.id} className={TR}>
                  <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{fmtDay(r.checked_on)}</td>
                  <td className={TD}>{r.keyword}</td>
                  <td className={`${TD} font-semibold`}>{r.position === null ? "—" : `#${r.position}`}</td>
                  <td className={TD}>{fmtNum(r.search_volume)}</td>
                  <td className={`${TD} text-xs text-[var(--color-charcoal-light)]`}>{SOURCE_LABELS[r.source] ?? r.source}</td>
                  <td className={`${TD} text-xs text-[var(--color-charcoal-light)]`}>{r.notes ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  )
}
