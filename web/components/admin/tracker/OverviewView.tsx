import Link from "next/link"
import { createAdminClient } from "@/lib/supabase/admin"
import { fmtDay } from "@/lib/crm/dates"
import { loadCrm } from "@/lib/crm/load"
import { needsAction, type ActionItem } from "@/lib/crm/needs-action"
import { awaitingClaim, buildShopRows } from "@/lib/crm/shops"
import { recentActivity } from "@/lib/crm/timeline"
import { STAGES } from "@/lib/crm/types"
import {
  LINK, LoadErrors, MUTED, Section, TR, Tile, Timeline, listHref, viewHref,
} from "@/components/admin/tracker/ui"

/** Tracker overview: where every request and shop stands, and what needs doing. */
export async function OverviewView() {
  const [{ data, golfers, timeline, errors, now }, clicks] = await Promise.all([loadCrm(), latestGoogleClicks()])
  const visible = golfers.filter((g) => !g.hidden)
  const shops = buildShopRows(data, golfers, timeline)
  const actions = needsAction(data, golfers, now)
  const cold = visible.filter((g) => g.closedReason === "cold").length
  const withStatus = (status: string) => shops.filter((s) => s.status === status).length

  return (
    <div>
      <LoadErrors errors={errors} />

      <h2 className="font-display text-lg text-[var(--color-charcoal)] mb-3">Golfer requests</h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {STAGES.map((s) => {
          const n = visible.filter((g) => g.stage === s.value).length
          return (
            <Tile
              key={s.value}
              label={s.value === "closed" ? `Closed (${cold} went cold)` : s.label}
              value={n}
              href={listHref("golfers", { stage: s.value })}
              urgent={s.value === "new" && n > 0}
            />
          )
        })}
      </div>

      <h2 className="font-display text-lg text-[var(--color-charcoal)] mt-8 mb-3">Shops</h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Tile
          label="Claim pending" value={withStatus("claim_pending")}
          href={listHref("shops", { status: "claim_pending" })} urgent={withStatus("claim_pending") > 0}
        />
        <Tile label="Verified (claimed)" value={withStatus("verified")} href={listHref("shops", { status: "verified" })} />
        <Tile label="Pitched, awaiting claim" value={shops.filter(awaitingClaim).length} href={listHref("shops", { pitched: "1" })} />
        <Tile label="Declined" value={withStatus("declined")} href={listHref("shops", { status: "declined" })} />
        <Tile label="Inactive" value={withStatus("inactive")} href={listHref("shops", { status: "inactive" })} />
        <Tile label="Featured" value={shops.filter((s) => s.featured).length} href={listHref("shops", { featured: "1" })} />
        <Tile
          label="Used their free request" value={shops.filter((s) => s.shop.free_request_used_at).length}
          href={listHref("shops", { free: "1" })}
        />
      </div>

      <Section title={`Needs action (${actions.length})`}>
        {actions.length === 0
          ? <p className={`text-sm ${MUTED}`}>Nothing is waiting on you.</p>
          : <ActionList items={actions} />}
      </Section>

      <Section title="Recent activity" note="The latest 30 things that happened, newest first.">
        <Timeline items={recentActivity(timeline)} shops={data.shops} empty="No activity yet." linkSubjects />
      </Section>

      <p className={`mt-6 text-sm ${MUTED}`}>
        {clicks
          ? <>Google search clicks, {fmtDay(clicks.period_start)} to {fmtDay(clicks.period_end)}: {clicks.clicks.toLocaleString("en-US")}. </>
          : "No Google clicks recorded yet. "}
        <Link href={viewHref("seo")} className={LINK}>See SEO & traffic</Link>
      </p>
    </div>
  )
}

function ActionList({ items }: { items: ActionItem[] }) {
  const groups = [...new Set(items.map((i) => i.group))]
  return (
    <div className="space-y-5 text-sm">
      {groups.map((group) => (
        <div key={group}>
          <h3 className={`text-xs uppercase tracking-wider font-semibold ${MUTED}`}>{group}</h3>
          <ul>
            {items.filter((i) => i.group === group).map((i) => (
              <li key={i.id} className={`flex flex-wrap justify-between gap-x-4 py-2 ${TR}`}>
                <Link href={i.href} className={LINK}>{i.label}</Link>
                <span className={MUTED}>{i.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** The newest calendar-month Google figure on record. Stored values only. */
async function latestGoogleClicks() {
  const { data } = await createAdminClient()
    .from("cfd_traffic_snapshots")
    .select("clicks,period_start,period_end")
    .eq("source", "gsc")
    .eq("scope", "monthly")
    .not("clicks", "is", null)
    .order("period_end", { ascending: false })
    .limit(1)
    .maybeSingle()
  return data as { clicks: number; period_start: string; period_end: string } | null
}
