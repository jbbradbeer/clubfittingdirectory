import Link from "next/link"
import { FilterBar } from "@/components/admin/FilterBar"
import { Pagination } from "@/components/admin/Pagination"
import { fmtDay, fmtTs } from "@/lib/crm/dates"
import { CRM_WRITES_OFF, crmWritesAllowed } from "@/lib/crm/guard"
import { linkSubmissionToShop } from "@/app/admin/tracker/actions"
import { ShopPickForm } from "@/components/admin/tracker/CrmForms"
import { loadCrm } from "@/lib/crm/load"
import {
  buildShopRows, filterShops, shopHref, unlinkedHref, unlinkedRows, unlistedSubmissions, type CrmShopRow,
} from "@/lib/crm/shops"
import { INQUIRY_STATUSES, PITCH_STATUSES, VERIFICATION_STATUSES, labelOf } from "@/lib/crm/types"
import {
  Check, Field, FilterForm, LINK, LoadErrors, MUTED, Pill, PitchPill, Section, Select, TD, TH, TR,
  TogglePills, VerificationPill, type Query,
} from "@/components/admin/tracker/ui"

const PAGE_SIZE = 25

const LISTING = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
] as const

/** Every shop that has interacted with us, plus rows with no listing behind them. */
export async function ShopsView({ query }: { query: Query }) {
  const { data, golfers, timeline, errors } = await loadCrm()
  const all = buildShopRows(data, golfers, timeline)
  const { rows, statusCounts } = filterShops(all, {
    q: query.q,
    statuses: query.status?.split(",").filter(Boolean),
    listing: query.listing,
    state: query.state,
    pitched: query.pitched === "1",
    leads: query.leads === "1",
    freeUsed: query.free === "1",
    featured: query.featured === "1",
    updates: query.updates === "1",
    claimPending: query.claim === "1",
  })
  const onlyUnlinked = query.unlinked === "1"
  const page = Math.max(1, parseInt(query.page ?? "1", 10) || 1)
  const states = [...new Set(all.flatMap((r) => r.shop.state_code ?? []))].sort()
  const unlinked = unlinkedRows(data)
  const submissions = unlistedSubmissions(data.submissions)
  const off = crmWritesAllowed() ? undefined : CRM_WRITES_OFF

  return (
    <div>
      <LoadErrors errors={errors} />
      <FilterBar placeholder="Search shop, city or owner email…" />
      <TogglePills view="shops" param="status" query={query} options={VERIFICATION_STATUSES} counts={statusCounts} />
      <FilterForm view="shops" keep={{ q: query.q, status: query.status }}>
        <Field label="Listing"><Select name="listing" value={query.listing} options={LISTING} any="Any" /></Field>
        <Field label="State">
          <Select name="state" value={query.state} options={states.map((s) => ({ value: s, label: s }))} any="Any" />
        </Field>
        <Check name="pitched" label="Pitched, awaiting claim" on={query.pitched === "1"} />
        <Check name="claim" label="Claim pending" on={query.claim === "1"} />
        <Check name="leads" label="Received leads" on={query.leads === "1"} />
        <Check name="free" label="Free request used" on={query.free === "1"} />
        <Check name="featured" label="Featured" on={query.featured === "1"} />
        <Check name="updates" label="Open update request" on={query.updates === "1"} />
        <Check name="unlinked" label="Not linked to a listing" on={onlyUnlinked} />
      </FilterForm>

      {!onlyUnlinked && (
        <>
          <Section title={`Shops (${rows.length})`} note="Most recent activity first. A rerouted lead counts for both shops.">
            {rows.length === 0
              ? <p className={`text-sm ${MUTED}`}>No shops match these filters.</p>
              : <ShopTable rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} />}
          </Section>
          <Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} />
        </>
      )}

      {unlinked.length > 0 && (
        <Section title={`Not linked to a listing (${unlinked.length})`} note="Open one to connect it to its listing, if it has one.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className={TH}>Shop</th>
                <th className={TH}>Row</th>
                <th className={TH}>Status</th>
                <th className={TH}>Date</th>
              </tr>
            </thead>
            <tbody>
              {unlinked.map((r) => (
                <tr key={`${r.kind}:${r.id}`} className={TR}>
                  <td className={TD}><Link href={unlinkedHref(r.kind, r.id)} className={LINK}>{r.shopName}</Link></td>
                  <td className={`${TD} capitalize`}>{r.kind}</td>
                  <td className={TD}>
                    <Pill>{labelOf(r.kind === "inquiry" ? INQUIRY_STATUSES : PITCH_STATUSES, r.status)}</Pill>
                  </td>
                  <td className={`${TD} ${MUTED}`}>{r.date?.length === 10 ? fmtDay(r.date) : fmtTs(r.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {!onlyUnlinked && submissions.length > 0 && (
        <Section title={`New shop submissions (${submissions.length})`} note="Submitted shops with no linked listing yet. Review them in Submissions & Claims.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className={TH}>Shop</th>
                <th className={TH}>Location</th>
                <th className={TH}>Submitted</th>
                <th className={TH}>Review status</th>
                <th className={TH}>Link listing</th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((s) => (
                <tr key={s.id} className={TR}>
                  <td className={TD}>
                    <Link href={`/admin/submissions?status=${s.review_status}#submissions`} className={LINK}>{s.name}</Link>
                  </td>
                  <td className={TD}>{s.city}, {s.state_code}</td>
                  <td className={`${TD} ${MUTED}`}>{fmtTs(s.created_at)}</td>
                  <td className={TD}>
                    {s.review_status === "new" ? <Pill tone="warn">Waiting for review</Pill> : <Pill>Approved, listing not linked</Pill>}
                  </td>
                  <td className={TD}>
                    {s.review_status === "approved" && !s.published_shop_id ? (
                      <ShopPickForm action={linkSubmissionToShop} fields={{ id: s.id }} submitLabel="Link listing" disabledReason={off} />
                    ) : (
                      <span className={MUTED}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </div>
  )
}

const CLAIM_LABELS: Record<string, string> = { new: "waiting for review", approved: "approved", rejected: "rejected" }

function ShopTable({ rows }: { rows: CrmShopRow[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-[var(--color-border)]">
          <th className={TH}>Shop</th>
          <th className={TH}>Verification</th>
          <th className={TH}>Claim / submission</th>
          <th className={TH}>Leads</th>
          <th className={TH}>Free request</th>
          <th className={TH}>Featured</th>
          <th className={TH}>Owner email</th>
          <th className={TH}>Updates</th>
          <th className={TH}>Notes</th>
          <th className={TH}>Last activity</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.shop.id} className={TR}>
            <td className={`${TD} min-w-44`}>
              <Link href={shopHref(r.shop.id)} className={`font-medium ${LINK}`}>{r.shop.name}</Link>
              <p className={`text-xs ${MUTED}`}>
                {[r.shop.city, r.shop.state_code].filter(Boolean).join(", ")}
                {r.shop.status === "active"
                  ? <> · <Link href={`/listing/${r.shop.slug}`} className={LINK}>listing</Link></>
                  : ` · listing ${r.shop.status}`}
              </p>
            </td>
            <td className={TD}>
              <div className="flex flex-col items-start gap-1">
                <VerificationPill status={r.status} />
                <PitchPill
                  status={r.pitch?.status ?? "unknown"}
                  date={r.pitch?.status === "pitched" && r.pitch.pitched_at ? fmtDay(r.pitch.pitched_at) : undefined}
                />
                {r.doNotPitch && <span className="text-xs text-red-700">Do not pitch</span>}
              </div>
            </td>
            <td className={`${TD} text-xs ${MUTED}`}>
              {r.latestClaim && (
                <p>Claimed {fmtTs(r.latestClaim.created_at)}, {CLAIM_LABELS[r.latestClaim.review_status] ?? r.latestClaim.review_status}</p>
              )}
              {r.submittedAt && <p>Submitted {fmtTs(r.submittedAt)}</p>}
              {!r.latestClaim && !r.submittedAt && "—"}
            </td>
            <td className={`${TD} whitespace-nowrap`}>
              <span className="font-semibold">{r.leadsReceived}</span>
              {r.openLeads > 0 && <span className={`text-xs ${MUTED}`}> ({r.openLeads} open)</span>}
            </td>
            <td className={`${TD} text-xs ${MUTED}`}>
              {r.shop.free_request_used_at ? `Used ${fmtTs(r.shop.free_request_used_at)}` : "Available"}
            </td>
            <td className={`${TD} text-xs ${MUTED}`}>{featuredText(r)}</td>
            <td className={`${TD} text-xs break-all ${MUTED}`}>{r.ownerEmail ?? "—"}</td>
            <td className={TD}>{r.openUpdates > 0 ? <Pill tone="warn">{r.openUpdates} open</Pill> : "0"}</td>
            <td className={TD}>{r.notesCount}</td>
            <td className={`${TD} whitespace-nowrap ${MUTED}`}>{fmtTs(r.lastActivity)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function featuredText({ featured, shop }: Pick<CrmShopRow, "featured" | "shop">): string {
  if (!featured) return "No"
  const plan = shop.verified_plan ? `, ${shop.verified_plan}` : ""
  return `Yes${plan}${shop.verified_expires_at ? `, expires ${fmtTs(shop.verified_expires_at)}` : ""}`
}
