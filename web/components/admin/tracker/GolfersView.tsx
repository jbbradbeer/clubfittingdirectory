import Link from "next/link"
import { FilterBar } from "@/components/admin/FilterBar"
import { Pagination } from "@/components/admin/Pagination"
import { fmtTs } from "@/lib/crm/dates"
import { GOLFER_SOURCES, filterGolfers, golferHref } from "@/lib/crm/leads"
import { loadCrm } from "@/lib/crm/load"
import { shopHref } from "@/lib/crm/shops"
import { CLOSED_REASONS, STAGES, labelOf } from "@/lib/crm/types"
import {
  Check, Field, FilterForm, INPUT, LINK, LoadErrors, MUTED, Pill, Section, Select, StagePill, TD, TH, TR,
  TogglePills, type Query,
} from "@/components/admin/tracker/ui"

const PAGE_SIZE = 25

const SORTS = [
  { value: "received", label: "Received, newest first" },
  { value: "activity", label: "Last activity" },
  { value: "stage", label: "Stage" },
] as const

/**
 * Every golfer request once, from the web form and email.
 * PRIVACY: shows golfer names. Server Component behind isAdmin(); the search
 * box and pager are client components and receive no golfer data.
 */
export async function GolfersView({ query }: { query: Query }) {
  const { data, golfers, errors } = await loadCrm()
  const { rows, stageCounts } = filterGolfers(golfers, {
    q: query.q,
    stages: query.stage?.split(",").filter(Boolean),
    closedReason: query.reason,
    source: query.source,
    state: query.state,
    shop: query.shop,
    from: query.from,
    to: query.to,
    stale: query.stale === "1",
    held: query.held === "1",
    showHidden: query.hidden === "1",
    sort: query.sort,
  }, data.shops)
  const page = Math.max(1, parseInt(query.page ?? "1", 10) || 1)
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const hiddenCount = golfers.filter((g) => g.hidden).length

  const matched = [...new Set(golfers.flatMap((g) => [g.shopId, g.reroutedFromId]))]
    .flatMap((id) => (id ? data.shops.get(id) ?? [] : []))
    .sort((a, b) => a.name.localeCompare(b.name))
  const states = [...new Set(matched.flatMap((s) => s.state_code ?? []))].sort()

  return (
    <div>
      <LoadErrors errors={errors} />
      <FilterBar placeholder="Search golfer, email, shop or ref…" />
      <TogglePills view="golfers" param="stage" query={query} options={STAGES} counts={stageCounts} />
      <FilterForm view="golfers" keep={{ q: query.q, stage: query.stage }}>
        <Field label="Source"><Select name="source" value={query.source} options={GOLFER_SOURCES} any="Any" /></Field>
        <Field label="Shop state">
          <Select name="state" value={query.state} options={states.map((s) => ({ value: s, label: s }))} any="Any" />
        </Field>
        <Field label="Shop">
          <Select name="shop" value={query.shop} options={matched.map((s) => ({ value: s.id, label: s.name }))} any="Any" />
        </Field>
        <Field label="Closed reason"><Select name="reason" value={query.reason} options={CLOSED_REASONS} any="Any" /></Field>
        <Field label="Received from"><input type="date" name="from" defaultValue={query.from} className={INPUT} /></Field>
        <Field label="to"><input type="date" name="to" defaultValue={query.to} className={INPUT} /></Field>
        <Field label="Sort by"><Select name="sort" value={query.sort ?? "received"} options={SORTS} /></Field>
        <Check name="stale" label="No activity for 7+ days" on={query.stale === "1"} />
        <Check name="held" label="Held" on={query.held === "1"} />
        <Check name="hidden" label={`Show hidden/tests (${hiddenCount})`} on={query.hidden === "1"} />
      </FilterForm>

      <Section title={`Golfer requests (${rows.length})`} note="Form and email requests, each shown once. Full email threads stay in Gmail.">
        {shown.length === 0 ? (
          <p className={`text-sm ${MUTED}`}>No requests match these filters.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className={TH}>Ref</th>
                <th className={TH}>Received</th>
                <th className={TH}>Golfer</th>
                <th className={TH}>Shop</th>
                <th className={TH}>Request</th>
                <th className={TH}>Stage</th>
                <th className={TH}>Last activity</th>
                <th className={TH}>Source</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => {
                const shop = g.shopId ? data.shops.get(g.shopId) : undefined
                return (
                  <tr key={g.key} className={TR}>
                    <td className={`${TD} whitespace-nowrap`}>
                      <Link href={golferHref(g.key)} className={`font-medium ${LINK}`}>{g.ref}</Link>
                    </td>
                    <td className={`${TD} whitespace-nowrap ${MUTED}`}>{fmtTs(g.receivedAt)}</td>
                    <td className={TD}>
                      <p className="font-medium text-[var(--color-charcoal)]">{g.name}</p>
                      <p className={`text-xs ${MUTED}`}>{g.location ?? "—"}</p>
                    </td>
                    <td className={TD}>
                      {shop ? <Link href={shopHref(shop.id)} className={LINK}>{shop.name}</Link> : g.shopName ?? "—"}
                      {shop && <p className={`text-xs ${MUTED}`}>{[shop.city, shop.state_code].filter(Boolean).join(", ")}</p>}
                      {(g.reroutedFromName || g.reroutedFromId) && (
                        <p className={`text-xs ${MUTED}`}>
                          rerouted from {g.reroutedFromName ?? data.shops.get(g.reroutedFromId!)?.name ?? "another shop"}
                        </p>
                      )}
                    </td>
                    <td className={`${TD} max-w-xs ${MUTED}`}>{g.summary}</td>
                    <td className={TD}>
                      <div className="flex flex-col items-start gap-1">
                        <StagePill stage={g.stage} closedReason={g.closedReason} />
                        {g.held && <Pill tone="warn">Held</Pill>}
                        {g.hidden && <Pill>Hidden/test</Pill>}
                      </div>
                    </td>
                    <td className={`${TD} whitespace-nowrap ${MUTED}`}>
                      {fmtTs(g.lastActivity)}
                      {g.stale && <p className="text-xs text-[var(--color-gold-ink)]">7+ days ago</p>}
                    </td>
                    <td className={`${TD} whitespace-nowrap ${MUTED}`}>{labelOf(GOLFER_SOURCES, g.source)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} />
    </div>
  )
}
