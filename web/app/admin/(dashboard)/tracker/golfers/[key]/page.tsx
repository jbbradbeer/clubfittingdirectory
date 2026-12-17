import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { hideLead, setLeadShop, setLeadStage, unhideLead } from "@/app/admin/tracker/actions"
import { ActionButton } from "@/components/admin/ActionButton"
import { CrmForm, ShopPickForm } from "@/components/admin/tracker/CrmForms"
import {
  Facts, Field, LINK, LoadErrors, MUTED, Notes, Pill, Section, Select, StagePill, Timeline, TrackerNav, VerificationPill,
} from "@/components/admin/tracker/ui"
import { featuredText } from "@/components/admin/tracker/ShopsView"
import { isAdmin } from "@/lib/admin-auth"
import { fmtDay, fmtTs } from "@/lib/crm/dates"
import { CRM_WRITES_OFF, crmWritesAllowed } from "@/lib/crm/guard"
import { FITTING_LABELS, FORM_STATUS_LABELS, OUTCOME_LABELS, TIME_LABELS } from "@/lib/crm/labels"
import { GOLFER_SOURCES, findGolfer, golferHref } from "@/lib/crm/leads"
import { loadCrm } from "@/lib/crm/load"
import { buildShopRow, currentNotes, shopHref } from "@/lib/crm/shops"
import { golferTimeline } from "@/lib/crm/timeline"
import { CLOSED_REASONS, STAGES, labelOf } from "@/lib/crm/types"

export const dynamic = "force-dynamic"

// Private: shows a golfer's contact details. The title never names them.
export const metadata: Metadata = {
  title: "Admin — Golfer request",
  robots: { index: false, follow: false },
}

const STAGE_BUTTON =
  "px-3 py-1.5 text-xs font-semibold rounded-full transition-colors cursor-pointer border border-[var(--color-border)] text-[var(--color-charcoal)] hover:bg-[var(--color-cream)] disabled:cursor-not-allowed"

export default async function GolferPage({ params }: { params: Promise<{ key: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login")
  const key = decodeKey((await params).key)
  const { data, golfers, timeline, errors } = await loadCrm()
  const g = findGolfer(golfers, key)
  if (!g) {
    // A failed load isn't a missing record.
    if (errors.length > 0) return <div><TrackerNav active="golfers" /><LoadErrors errors={errors} /></div>
    notFound()
  }
  // A form-only request gets a CRM record on its first edit; follow it there.
  if (g.key !== key) redirect(golferHref(g.key))

  const off = crmWritesAllowed() ? undefined : CRM_WRITES_OFF
  const { request, lead } = g
  const shopRecord = g.shopId ? data.shops.get(g.shopId) : undefined
  const shop = shopRecord ? buildShopRow(shopRecord, data, golfers, timeline) : null
  const reroutedFrom = g.reroutedFromId ? data.shops.get(g.reroutedFromId) : undefined
  const threads = lead?.thread_count ?? 0
  const notes = currentNotes(data.notes).filter(
    (n) => (lead && n.cfd_lead_id === lead.id) || (request && n.fitting_request_id === request.id),
  )

  return (
    <div>
      <TrackerNav active="golfers" />
      <LoadErrors errors={errors} />

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-2xl text-[var(--color-charcoal)]">{g.ref}: {g.name}</h2>
        <StagePill stage={g.stage} closedReason={g.closedReason} />
        {g.held && <Pill tone="warn">Held</Pill>}
        {g.hidden && <Pill>Hidden/test</Pill>}
      </div>
      <p className={`mt-1 text-sm ${MUTED}`}>
        Received {fmtTs(g.receivedAt)} · {labelOf(GOLFER_SOURCES, g.source)}
        {threads > 0 && ` · ${threads} email thread${threads === 1 ? "" : "s"} in Gmail`}
      </p>
      {g.held && (
        <p className="mt-2 text-sm text-amber-700">
          Held: this shop has used its free request and isn&apos;t Featured, so the golfer&apos;s details haven&apos;t gone to it.
        </p>
      )}

      <Section title="Request">
        <Facts
          rows={[
            ["Email", g.email && <a href={`mailto:${g.email}`} className={LINK}>{g.email}</a>],
            ["Phone", g.phone && <a href={`tel:${g.phone}`} className={LINK}>{g.phone}</a>],
            ["Golfer location", g.location],
            ["Summary", g.summary],
            ...(request
              ? ([
                  ["Fitting type", FITTING_LABELS[request.fitting_type ?? ""] ?? request.fitting_type],
                  ["Preferred date", request.preferred_date && (/^\d{4}-\d{2}-\d{2}$/.test(request.preferred_date) ? fmtDay(request.preferred_date) : request.preferred_date)],
                  ["Preferred time", TIME_LABELS[request.preferred_time ?? ""] ?? request.preferred_time],
                  ["Golfer's notes on the form", request.notes],
                  ["Form status (for reference)", FORM_STATUS_LABELS[request.status] ?? request.status],
                  ["Form outcome (for reference)", request.outcome && (OUTCOME_LABELS[request.outcome] ?? request.outcome)],
                ] as [string, React.ReactNode][])
              : []),
          ]}
        />
      </Section>

      <Section title="Matched shop">
        {shop ? (
          <div className="text-sm space-y-2">
            <p>
              <Link href={shopHref(shop.shop.id)} className={`font-medium ${LINK}`}>{shop.shop.name}</Link>
              <span className={MUTED}> {[shop.shop.city, shop.shop.state_code].filter(Boolean).join(", ")}</span>
              {shop.shop.status === "active" && <> · <Link href={`/listing/${shop.shop.slug}`} className={LINK}>public listing</Link></>}
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <VerificationPill status={shop.status} />
              <span className={MUTED}>
                Free request: {shop.shop.free_request_used_at ? `used ${fmtTs(shop.shop.free_request_used_at)}` : "available"} · Featured: {featuredText(shop)}
              </span>
            </p>
          </div>
        ) : (
          <p className={`text-sm ${MUTED}`}>{g.shopName ? `${g.shopName} (no listing linked)` : "No shop matched yet."}</p>
        )}
        {(g.reroutedFromId || g.reroutedFromName) && (
          <p className={`mt-2 text-sm ${MUTED}`}>
            Rerouted from{" "}
            {reroutedFrom
              ? <Link href={shopHref(reroutedFrom.id)} className={LINK}>{reroutedFrom.name}</Link>
              : g.reroutedFromName ?? "another shop"}
            . Earlier moves are in the timeline.
          </p>
        )}
      </Section>

      <Section title="Actions" note="Nothing saves until you click a button. The CRM never sends email." scroll={false}>
        <div className="space-y-6">
          <div>
            <p className={`text-xs uppercase tracking-wider mb-2 ${MUTED}`}>Move to</p>
            <div className="flex flex-wrap items-start gap-2">
              {STAGES.filter((s) => s.value !== "closed" && s.value !== g.stage).map((s) => (
                <ActionButton
                  key={s.value} action={setLeadStage} fields={{ key: g.key, stage: s.value }}
                  className={STAGE_BUTTON} disabledReason={off}
                >
                  {s.label}
                </ActionButton>
              ))}
            </div>
            <div className="mt-3">
              <CrmForm
                action={setLeadStage} fields={{ key: g.key, stage: "closed" }}
                submitLabel={g.stage === "closed" ? "Change reason" : "Close request"} disabledReason={off}
              >
                <Field label="Closed because"><Select name="closed_reason" value={g.closedReason ?? "completed"} options={CLOSED_REASONS} /></Field>
              </CrmForm>
            </div>
          </div>
          <div>
            <p className={`text-xs uppercase tracking-wider mb-2 ${MUTED}`}>Change matched shop</p>
            <ShopPickForm action={setLeadShop} fields={{ key: g.key }} submitLabel="Change shop" disabledReason={off} />
            <p className={`mt-1 text-xs ${MUTED}`}>The current shop is kept as &ldquo;rerouted from&rdquo;.</p>
          </div>
          <div>
            <p className={`text-xs uppercase tracking-wider mb-2 ${MUTED}`}>Tests</p>
            {g.hidden === "auto" ? (
              <p className={`text-sm ${MUTED}`}>Hidden automatically because it looks like one of our own tests.</p>
            ) : (
              <ActionButton
                action={g.hidden ? unhideLead : hideLead} fields={{ key: g.key }}
                className={STAGE_BUTTON} disabledReason={off}
              >
                {g.hidden ? "Show in lists again" : "Mark as test and hide"}
              </ActionButton>
            )}
          </div>
        </div>
      </Section>

      <Notes notes={notes} target={{ key: g.key }} disabledReason={off} trackerNotes={[lead?.notes]} />

      <Section title="Timeline">
        <Timeline items={golferTimeline(timeline, g.key)} shops={data.shops} empty="Nothing recorded yet." />
      </Section>
    </div>
  )
}

/* Dynamic segments arrive still URL-encoded ("cfd%3A…"). */
function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
