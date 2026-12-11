import { createAdminClient } from "@/lib/supabase/admin"

/**
 * Tracker tab — the founder's single view of growth: every golfer lead and
 * its status, shop inquiries + each shop's verification pitch status, leads
 * per shop, and organic traffic/rankings history (migration 028_tracker).
 *
 * PRIVACY: golfer names/emails come from cfd_leads (service-role only) and are
 * rendered here server-side, behind isAdmin() in the page. This is a Server
 * Component — nothing here ships table data to a client bundle. Never import
 * this panel or its queries into a public route.
 */

const GOAL_CLICKS = 1000
const GOAL_DATE = "Jun 30, 2027"

const LEAD_STATUSES = [
  { value: "new", label: "New" },
  { value: "intro_sent", label: "Intro sent" },
  { value: "fitting_booked", label: "Fitting booked" },
  { value: "closed", label: "Closed" },
] as const

const VERIFY_LABELS: Record<string, string> = {
  verified: "Verified",
  pitched: "Pitched",
  declined: "Declined",
  unknown: "Unknown",
  inactive: "Inactive",
}

interface Lead {
  id: string
  ref: string | null
  received_at: string
  golfer_name: string
  golfer_email: string | null
  golfer_location: string | null
  request_summary: string | null
  shop_id: string | null
  shop_name: string | null
  rerouted_from_shop_id: string | null
  rerouted_from_shop_name: string | null
  status: string
  last_activity_on: string | null
}

interface Inquiry {
  id: string
  shop_name: string
  contact_name: string | null
  kind: string
  summary: string | null
  status: string
  received_at: string | null
  last_activity_on: string | null
}

interface Verification {
  id: string
  shop_id: string | null
  shop_name: string
  status: string
  do_not_pitch: boolean
  pitched_at: string | null
  verified_at: string | null
  declined_at: string | null
  notes: string | null
}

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

/** Date-only values (YYYY-MM-DD) are formatted without a timezone shift. */
function fmtDay(d: string | null): string {
  if (!d) return "—"
  const [y, m, day] = d.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  })
}

function fmtTs(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York",
  })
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

function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "good" | "warn" | "bad" | "neutral" }) {
  const cls = {
    good: "bg-[var(--color-forest-tint)] text-[var(--color-forest)]",
    warn: "bg-[var(--color-gold-tint)] text-[var(--color-gold-ink)]",
    bad: "bg-red-50 text-red-700",
    neutral: "bg-[var(--color-cream)] text-[var(--color-charcoal-light)]",
  }[tone]
  return <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${cls}`}>{children}</span>
}

function leadTone(s: string) {
  return s === "fitting_booked" ? "good" : s === "new" ? "warn" : s === "closed" ? "neutral" : "neutral"
}
function verifyTone(s: string) {
  return s === "verified" ? "good" : s === "pitched" ? "warn" : s === "declined" || s === "inactive" ? "bad" : "neutral"
}

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="mt-8 bg-white border border-[var(--color-border)] rounded-2xl shadow-card p-6">
      <h2 className="font-display text-lg text-[var(--color-charcoal)]">{title}</h2>
      {note && <p className="text-sm text-[var(--color-charcoal-light)] mt-1">{note}</p>}
      <div className="mt-4 overflow-x-auto">{children}</div>
    </div>
  )
}

const TH = "py-2 pr-3 text-left text-xs uppercase tracking-wider text-[var(--color-charcoal-light)] font-semibold"
const TD = "py-2.5 pr-3 align-top"
const TR = "border-b border-[var(--color-line)] last:border-0"

export async function TrackerPanel() {
  const supabase = createAdminClient()

  const [leadsRes, inqRes, verRes, snapRes, rankRes] = await Promise.all([
    supabase
      .from("cfd_leads")
      .select("id,ref,received_at,golfer_name,golfer_email,golfer_location,request_summary,shop_id,shop_name,rerouted_from_shop_id,rerouted_from_shop_name,status,last_activity_on")
      .order("received_at", { ascending: false }),
    supabase
      .from("cfd_shop_inquiries")
      .select("id,shop_name,contact_name,kind,summary,status,received_at,last_activity_on")
      .order("received_at", { ascending: false }),
    supabase
      .from("cfd_shop_verification")
      .select("id,shop_id,shop_name,status,do_not_pitch,pitched_at,verified_at,declined_at,notes")
      .order("shop_name"),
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

  const leads = (leadsRes.data ?? []) as Lead[]
  const inquiries = (inqRes.data ?? []) as Inquiry[]
  const verifications = (verRes.data ?? []) as Verification[]
  const snapshots = (snapRes.data ?? []) as Snapshot[]
  const rankings = (rankRes.data ?? []) as Ranking[]
  const loadErrors = [leadsRes, inqRes, verRes, snapRes, rankRes]
    .map((r) => r.error?.message)
    .filter(Boolean)

  // ── Lead counts by status ──
  const byStatus: Record<string, number> = {}
  for (const l of leads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1

  // ── Leads per shop (a rerouted lead counts for both shops) ──
  const perShop = new Map<string, { name: string; total: number; open: number; rerouted: number }>()
  const bump = (key: string, name: string, open: boolean, rerouted: boolean) => {
    const row = perShop.get(key) ?? { name, total: 0, open: 0, rerouted: 0 }
    row.total += 1
    if (open) row.open += 1
    if (rerouted) row.rerouted += 1
    perShop.set(key, row)
  }
  for (const l of leads) {
    const open = l.status === "new" || l.status === "intro_sent"
    if (l.shop_name) bump(l.shop_id ?? l.shop_name, l.shop_name, open, false)
    if (l.rerouted_from_shop_name)
      bump(l.rerouted_from_shop_id ?? l.rerouted_from_shop_name, l.rerouted_from_shop_name, false, true)
  }
  const verifyByShop = new Map<string, Verification>()
  for (const v of verifications) verifyByShop.set(v.shop_id ?? v.shop_name, v)
  const perShopRows = [...perShop.entries()]
    .map(([key, r]) => ({ key, ...r, verify: verifyByShop.get(key)?.status ?? "unknown" }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))

  const verifyCounts: Record<string, number> = {}
  for (const v of verifications) verifyCounts[v.status] = (verifyCounts[v.status] ?? 0) + 1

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

      {/* ── Headline tiles ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {LEAD_STATUSES.map((s) => (
          <div key={s.value} className={`bg-white border rounded-xl p-4 ${
            s.value === "new" && (byStatus.new ?? 0) > 0 ? "border-[var(--color-gold)]" : "border-[var(--color-border)]"
          }`}>
            <p className="text-2xl font-display text-[var(--color-charcoal)]">{byStatus[s.value] ?? 0}</p>
            <p className="text-xs uppercase tracking-wider text-[var(--color-charcoal-light)]">Leads · {s.label}</p>
          </div>
        ))}
      </div>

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

      {/* ── Leads ── */}
      <Section title={`Golfer leads (${leads.length})`} note="Status only. Full email threads stay in Gmail.">
        {leads.length === 0 ? (
          <p className="text-sm text-[var(--color-charcoal-light)]">No leads yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className={TH}>Received</th>
                <th className={TH}>Golfer</th>
                <th className={TH}>Request</th>
                <th className={TH}>Shop</th>
                <th className={TH}>Status</th>
                <th className={TH}>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className={TR}>
                  <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{fmtTs(l.received_at)}</td>
                  <td className={TD}>
                    <p className="font-medium text-[var(--color-charcoal)]">{l.golfer_name}</p>
                    {l.golfer_email && <p className="text-xs text-[var(--color-charcoal-light)]">{l.golfer_email}</p>}
                  </td>
                  <td className={`${TD} text-[var(--color-charcoal-light)] max-w-xs`}>{l.request_summary ?? "—"}</td>
                  <td className={TD}>
                    {l.shop_name ?? "—"}
                    {l.rerouted_from_shop_name && (
                      <p className="text-xs text-[var(--color-charcoal-light)]">rerouted from {l.rerouted_from_shop_name}</p>
                    )}
                  </td>
                  <td className={TD}>
                    <Pill tone={leadTone(l.status)}>
                      {LEAD_STATUSES.find((s) => s.value === l.status)?.label ?? l.status}
                    </Pill>
                  </td>
                  <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{fmtDay(l.last_activity_on)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {/* ── Leads per shop ── */}
      <Section title="Leads received per shop" note="A rerouted lead counts for both shops.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className={TH}>Shop</th>
              <th className={TH}>Leads</th>
              <th className={TH}>Open</th>
              <th className={TH}>Verification</th>
            </tr>
          </thead>
          <tbody>
            {perShopRows.map((r) => (
              <tr key={r.key} className={TR}>
                <td className={TD}>{r.name}</td>
                <td className={`${TD} font-semibold`}>
                  {r.total}
                  {r.rerouted > 0 && <span className="font-normal text-xs text-[var(--color-charcoal-light)]"> ({r.rerouted} rerouted away)</span>}
                </td>
                <td className={TD}>{r.open}</td>
                <td className={TD}><Pill tone={verifyTone(r.verify)}>{VERIFY_LABELS[r.verify] ?? r.verify}</Pill></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {/* ── Verification status ── */}
      <Section
        title={`Shop verification (${verifications.length})`}
        note={Object.entries(verifyCounts).map(([k, n]) => `${VERIFY_LABELS[k] ?? k} ${n}`).join(" · ")}
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className={TH}>Shop</th>
              <th className={TH}>Status</th>
              <th className={TH}>Pitched</th>
              <th className={TH}>Verified / declined</th>
              <th className={TH}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {verifications.map((v) => (
              <tr key={v.id} className={TR}>
                <td className={TD}>{v.shop_name}</td>
                <td className={TD}>
                  <Pill tone={verifyTone(v.status)}>{VERIFY_LABELS[v.status] ?? v.status}</Pill>
                  {v.do_not_pitch && <p className="text-xs text-red-700 mt-1">Do not pitch</p>}
                </td>
                <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{fmtDay(v.pitched_at)}</td>
                <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>
                  {v.verified_at ? fmtDay(v.verified_at) : v.declined_at ? fmtDay(v.declined_at) : "—"}
                </td>
                <td className={`${TD} text-xs text-[var(--color-charcoal-light)] max-w-sm`}>{v.notes ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {/* ── Shop inquiries ── */}
      <Section title={`Shop inquiries (${inquiries.length})`} note="Listing, verification and correction requests from shops.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className={TH}>Received</th>
              <th className={TH}>Shop</th>
              <th className={TH}>Type</th>
              <th className={TH}>Summary</th>
              <th className={TH}>Status</th>
            </tr>
          </thead>
          <tbody>
            {inquiries.map((i) => (
              <tr key={i.id} className={TR}>
                <td className={`${TD} whitespace-nowrap text-[var(--color-charcoal-light)]`}>{fmtTs(i.received_at)}</td>
                <td className={TD}>
                  {i.shop_name}
                  {i.contact_name && <p className="text-xs text-[var(--color-charcoal-light)]">{i.contact_name}</p>}
                </td>
                <td className={`${TD} capitalize`}>{i.kind}</td>
                <td className={`${TD} text-[var(--color-charcoal-light)] max-w-sm`}>{i.summary ?? "—"}</td>
                <td className={TD}>
                  <Pill tone={i.status === "open" ? "warn" : i.status === "declined" ? "bad" : i.status === "resolved" ? "good" : "neutral"}>
                    {i.status}
                  </Pill>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
