import Link from "next/link"
import { CrmForm } from "@/components/admin/tracker/CrmForms"
import { addNote } from "@/app/admin/tracker/actions"
import { fmtTs } from "@/lib/crm/dates"
import { golferHref } from "@/lib/crm/leads"
import { shopHref } from "@/lib/crm/shops"
import type { TimelineItem } from "@/lib/crm/timeline"
import {
  CLOSED_REASONS, PITCH_STATUSES, STAGES, VERIFICATION_STATUSES, labelOf,
  type NoteRow, type ShopRecord, type Stage, type VerificationStatus,
} from "@/lib/crm/types"

/** Shared pieces of the Tracker tab. Server Components. */

type Tone = "good" | "warn" | "bad" | "neutral"

export function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  const cls = {
    good: "bg-[var(--color-forest-tint)] text-[var(--color-forest)]",
    warn: "bg-[var(--color-gold-tint)] text-[var(--color-gold-ink)]",
    bad: "bg-red-50 text-red-700",
    neutral: "bg-[var(--color-cream)] text-[var(--color-charcoal-light)]",
  }[tone]
  return <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${cls}`}>{children}</span>
}

export function Section({ title, children, note, scroll = true }: {
  title: string
  children: React.ReactNode
  note?: React.ReactNode
  /** Sideways scrolling for wide tables. Turn off where a dropdown must spill out of the box. */
  scroll?: boolean
}) {
  return (
    <div className="mt-8 bg-white border border-[var(--color-border)] rounded-2xl shadow-card p-6">
      <h2 className="font-display text-lg text-[var(--color-charcoal)]">{title}</h2>
      {note && <p className="text-sm text-[var(--color-charcoal-light)] mt-1">{note}</p>}
      <div className={`mt-4 ${scroll ? "overflow-x-auto" : ""}`}>{children}</div>
    </div>
  )
}

export function Tile({ label, value, href, urgent }: { label: string; value: React.ReactNode; href: string; urgent?: boolean }) {
  return (
    <Link
      href={href}
      className={`bg-white border rounded-xl p-4 transition-colors hover:border-[var(--color-forest)] ${
        urgent ? "border-[var(--color-gold)]" : "border-[var(--color-border)]"
      }`}
    >
      <p className="text-2xl font-display text-[var(--color-charcoal)]">{value}</p>
      <p className="text-xs uppercase tracking-wider text-[var(--color-charcoal-light)]">{label}</p>
    </Link>
  )
}

export const TH = "py-2 pr-3 text-left text-xs uppercase tracking-wider text-[var(--color-charcoal-light)] font-semibold"
export const TD = "py-2.5 pr-3 align-top"
export const TR = "border-b border-[var(--color-line)] last:border-0"
export const MUTED = "text-[var(--color-charcoal-light)]"
export const LINK = "text-[var(--color-forest)] hover:underline"
export const INPUT =
  "px-3 py-2 text-sm bg-white border border-[var(--color-border)] rounded-lg focus:outline-none focus:border-[var(--color-forest)]"
const PILL_LINK = "px-3 py-1 text-xs font-semibold rounded-full transition-colors"
const PILL_ON = "bg-[var(--color-forest)] text-white"
const PILL_OFF = "border border-[var(--color-border)] text-[var(--color-charcoal-light)] hover:bg-[var(--color-cream)]"

/* ── Navigation ── */

export const TRACKER_VIEWS = [
  { value: "overview", label: "Overview" },
  { value: "golfers", label: "Golfers" },
  { value: "shops", label: "Shops" },
  { value: "seo", label: "SEO & traffic" },
] as const
export type TrackerView = (typeof TRACKER_VIEWS)[number]["value"]

export const viewHref = (view: TrackerView) =>
  view === "overview" ? "/admin/tracker" : `/admin/tracker?view=${view}`

export function TrackerNav({ active }: { active: TrackerView }) {
  return (
    <nav aria-label="Tracker views" className="flex flex-wrap gap-1.5 mb-6">
      {TRACKER_VIEWS.map((v) => (
        <Link
          key={v.value}
          href={viewHref(v.value)}
          aria-current={v.value === active ? "page" : undefined}
          className={`${PILL_LINK} ${v.value === active ? PILL_ON : PILL_OFF}`}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  )
}

export function LoadErrors({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null
  return (
    <p className="mb-6 text-sm text-red-600">
      Some tracker data could not load, so counts and lists below may be incomplete: {errors.join("; ")}
    </p>
  )
}

/* ── Filters (all state lives in the URL) ── */

export type Query = Record<string, string | undefined>

export function listHref(view: TrackerView, query: Query): string {
  const params = new URLSearchParams({ view })
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v)
  return `/admin/tracker?${params}`
}

/** Pills that toggle one value in a comma-separated URL param. */
export function TogglePills({
  view, param, query, options, counts,
}: {
  view: TrackerView
  param: string
  query: Query
  options: readonly { value: string; label: string }[]
  counts: Record<string, number>
}) {
  const on = (query[param] ?? "").split(",").filter(Boolean)
  const href = (next: string[]) => listHref(view, { ...query, [param]: next.join(","), page: undefined })
  return (
    <div className="flex flex-wrap gap-1.5 mb-4">
      <Link href={href([])} className={`${PILL_LINK} ${on.length === 0 ? PILL_ON : PILL_OFF}`}>All</Link>
      {options.map((o) => {
        const active = on.includes(o.value)
        return (
          <Link
            key={o.value}
            href={href(active ? on.filter((v) => v !== o.value) : [...on, o.value])}
            aria-current={active ? "true" : undefined}
            className={`${PILL_LINK} ${active ? PILL_ON : PILL_OFF}`}
          >
            {o.label} {counts[o.value] ?? 0}
          </Link>
        )
      })}
    </div>
  )
}

/** A plain GET form: Apply reloads the list with the chosen filters in the URL. */
export function FilterForm({ view, keep, children }: { view: TrackerView; keep: Query; children: React.ReactNode }) {
  return (
    <div className="mb-6 text-sm">
      <form action="/admin/tracker" method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value={view} />
        {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        {children}
        <button className="px-4 py-2 text-sm font-semibold border border-[var(--color-forest)] rounded-lg text-[var(--color-forest)] hover:bg-[var(--color-forest-tint)] cursor-pointer">
          Apply
        </button>
      </form>
      {/* A full reload, so the search box empties along with the filters. */}
      <form action="/admin/tracker" method="get" className="mt-2">
        <input type="hidden" name="view" value={view} />
        <button className={`text-xs cursor-pointer ${LINK}`}>Clear all filters</button>
      </form>
    </div>
  )
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={`block text-xs mb-1 ${MUTED}`}>{label}</span>
      {children}
    </label>
  )
}

export function Select({
  name, value, options, any,
}: {
  name: string
  value?: string
  options: readonly { value: string; label: string }[]
  /** Label for the empty choice; leave out to require a pick. */
  any?: string
}) {
  return (
    <select name={name} defaultValue={value ?? ""} className={`${INPUT} max-w-56`}>
      {any !== undefined && <option value="">{any}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function Check({ name, label, on }: { name: string; label: string; on: boolean }) {
  return (
    <label className={`inline-flex items-center gap-1.5 py-2 ${MUTED}`}>
      <input type="checkbox" name={name} value="1" defaultChecked={on} />
      {label}
    </label>
  )
}

/* ── Status pills ── */

const STAGE_TONE: Record<Stage, Tone> = { new: "warn", intro_sent: "neutral", fitting_booked: "good", closed: "neutral" }

export function StagePill({ stage, closedReason }: { stage: Stage; closedReason: string | null }) {
  return (
    <Pill tone={STAGE_TONE[stage]}>
      {labelOf(STAGES, stage)}
      {closedReason && `: ${labelOf(CLOSED_REASONS, closedReason).toLowerCase()}`}
    </Pill>
  )
}

const VERIFY_TONE: Record<VerificationStatus, Tone> = {
  verified: "good", claim_pending: "warn", unclaimed: "neutral", declined: "bad", inactive: "bad",
}

export function VerificationPill({ status }: { status: VerificationStatus }) {
  return <Pill tone={VERIFY_TONE[status]}>{labelOf(VERIFICATION_STATUSES, status)}</Pill>
}

export function PitchPill({ status, date }: { status: string; date?: string }) {
  const tone: Tone = status === "pitched" ? "warn" : "neutral"
  return <Pill tone={tone}>{labelOf(PITCH_STATUSES, status)}{date ? ` ${date}` : ""}</Pill>
}

/* ── Timeline and notes ── */

export function Timeline({ items, shops, empty, linkSubjects = false }: {
  items: TimelineItem[]
  shops: Map<string, ShopRecord>
  empty: string
  /** Show which golfer request and shop each entry is about (the Overview feed). */
  linkSubjects?: boolean
}) {
  if (items.length === 0) return <p className={`text-sm ${MUTED}`}>{empty}</p>
  return (
    <ul className="text-sm">
      {items.map((i) => {
        const shop = linkSubjects && i.shopIds[0] ? shops.get(i.shopIds[0]) : undefined
        return (
          <li key={i.id} className={`flex gap-4 py-2 ${TR}`}>
            <span className={`shrink-0 w-24 ${MUTED}`}>{fmtTs(i.at)}</span>
            <span className="flex-1 min-w-0 text-[var(--color-charcoal)]">
              {i.label}
              {i.golferKey && <> · <Link href={golferHref(i.golferKey)} className={LINK}>{i.golferRef}</Link></>}
              {shop && <> · <Link href={shopHref(shop.id)} className={LINK}>{shop.name}</Link></>}
            </span>
            <span className={`shrink-0 text-xs pt-0.5 ${MUTED}`}>{i.actor}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function Notes({ notes, target, disabledReason, trackerNotes = [] }: {
  notes: NoteRow[]
  /** Which record a new note attaches to: key, shop_id or inquiry_id. */
  target: Record<string, string>
  disabledReason?: string
  /** Older notes kept on the tracker rows themselves; shown, not editable. */
  trackerNotes?: (string | null | undefined)[]
}) {
  const older = trackerNotes.filter((n): n is string => Boolean(n))
  return (
    <Section title={`Notes (${notes.length})`} note="Only admins see these. Notes can't be edited or deleted once saved.">
      <CrmForm action={addNote} fields={target} submitLabel="Add note" disabledReason={disabledReason}>
        <label className="w-full">
          <span className="sr-only">New note</span>
          <textarea name="body" required maxLength={4000} rows={3} placeholder="Write a note…" className={`${INPUT} w-full`} />
        </label>
      </CrmForm>
      <ul className="mt-4 space-y-3 text-sm">
        {notes.map((n) => (
          <li key={n.id}>
            <p className={`text-xs ${MUTED}`}>{fmtTs(n.created_at)} · {n.author}</p>
            <p className="whitespace-pre-wrap break-words text-[var(--color-charcoal)]">{n.body}</p>
          </li>
        ))}
        {older.map((n) => (
          <li key={n}>
            <p className={`text-xs ${MUTED}`}>Tracker note</p>
            <p className="whitespace-pre-wrap break-words text-[var(--color-charcoal)]">{n}</p>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** Label/value pairs on the detail pages. */
export function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className={`text-xs uppercase tracking-wider ${MUTED}`}>{label}</dt>
          <dd className="mt-0.5 break-words text-[var(--color-charcoal)]">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  )
}
