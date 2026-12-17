import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { setPitchStatus } from "@/app/admin/tracker/actions"
import { CrmForm } from "@/components/admin/tracker/CrmForms"
import { InquiryCard } from "@/components/admin/tracker/InquiryCard"
import { featuredText } from "@/components/admin/tracker/ShopsView"
import {
  Facts, Field, LINK, LoadErrors, MUTED, Notes, Pill, PitchPill, Section, Select, StagePill, TR,
  Timeline, TrackerNav, VerificationPill,
} from "@/components/admin/tracker/ui"
import { isAdmin } from "@/lib/admin-auth"
import { fmtDay, fmtTs } from "@/lib/crm/dates"
import { CRM_WRITES_OFF, crmWritesAllowed } from "@/lib/crm/guard"
import { golferHref } from "@/lib/crm/leads"
import { loadCrm } from "@/lib/crm/load"
import { buildShopRow, golfersForShop, notesForShop } from "@/lib/crm/shops"
import { shopTimeline } from "@/lib/crm/timeline"
import { PITCH_STATUSES } from "@/lib/crm/types"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Admin — Shop record",
  robots: { index: false, follow: false },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export default async function ShopRecordPage({ params }: { params: Promise<{ shopId: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login")
  const { shopId } = await params
  if (!UUID.test(shopId)) notFound()
  const [{ data, golfers, timeline, errors }, outreach] = await Promise.all([loadCrm({ shopId }), outreachFor(shopId)])
  const shop = data.shops.get(shopId)
  if (!shop) {
    // A failed load isn't a missing record.
    if (errors.length > 0) return <div><TrackerNav active="shops" /><LoadErrors errors={errors} /></div>
    notFound()
  }

  const off = crmWritesAllowed() ? undefined : CRM_WRITES_OFF
  const row = buildShopRow(shop, data, golfers, timeline)
  const related = golfersForShop(golfers, shopId)
  const claims = data.claims.filter((c) => c.shop_id === shopId)
  const submissions = data.submissions.filter((s) => s.published_shop_id === shopId)
  const updates = data.updates.filter((u) => u.shop_id === shopId)
  const ownerEdits = data.ownerEdits.filter((o) => o.shop_id === shopId)
  const inquiries = data.inquiries.filter((i) => i.shop_id === shopId)

  // A shop that said no isn't offered "Pitched"; "Verified" needs an approved claim.
  const saidNo = row.doNotPitch || row.pitch?.status === "declined"
  const pitchOptions = PITCH_STATUSES.filter(
    (s) =>
      s.value !== (row.pitch?.status ?? "") &&
      !(s.value === "pitched" && saidNo) &&
      !(s.value === "verified" && !shop.claimed_at),
  )

  return (
    <div>
      <TrackerNav active="shops" />
      <LoadErrors errors={errors} />

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-2xl text-[var(--color-charcoal)]">{shop.name}</h2>
        <VerificationPill status={row.status} />
        <PitchPill status={row.pitch?.status ?? "unknown"} />
        {row.doNotPitch && <Pill tone="bad">Do not pitch</Pill>}
      </div>
      <p className={`mt-1 text-sm ${MUTED}`}>
        {[shop.city, shop.state_code].filter(Boolean).join(", ")} · Listing {shop.status}
        {shop.status === "active" && <> · <Link href={`/listing/${shop.slug}`} className={LINK}>Public listing</Link></>}
        {" · "}<Link href={`/onboard/pay/${shop.slug}`} prefetch={false} className={LINK}>Featured payment page</Link>
      </p>

      <Section title="At a glance">
        <Facts
          rows={[
            ["Owner email", row.ownerEmail],
            ["Claimed", shop.claimed_at && fmtTs(shop.claimed_at)],
            ["Free request", shop.free_request_used_at ? `Used ${fmtTs(shop.free_request_used_at)}` : "Available"],
            ["Featured", featuredText(row)],
            ["Featured paid by", shop.featured_payer_email],
            ["Leads received", `${row.leadsReceived} (${row.openLeads} open)`],
            ["Pitched", row.pitch?.pitched_at && fmtDay(row.pitch.pitched_at)],
            ["Declined", row.pitch?.declined_at && fmtDay(row.pitch.declined_at)],
            ["Cold outreach", outreach],
          ]}
        />
      </Section>

      <Section title="Pitch status" note="Changes the tracker only, never the listing. Nothing saves until you click a button.">
        <div className="flex flex-wrap items-start gap-8">
          <CrmForm action={setPitchStatus} fields={{ shop_id: shopId }} submitLabel="Set status" disabledReason={off}>
            <Field label="Set to"><Select name="status" options={pitchOptions} value={pitchOptions[0]?.value} /></Field>
          </CrmForm>
          {!row.doNotPitch && (
            <CrmForm
              action={setPitchStatus} fields={{ shop_id: shopId, status: "do_not_pitch" }}
              submitLabel="Mark do not pitch" disabledReason={off}
              confirmText="Mark this shop do not pitch? It can't be undone from this screen."
            />
          )}
        </div>
      </Section>

      <Section title={`Golfer requests (${related.length})`}>
        {related.length === 0 ? <p className={`text-sm ${MUTED}`}>None yet.</p> : (
          <ul className="text-sm">
            {related.map((g) => (
              <li key={g.key} className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2 ${TR}`}>
                <Link href={golferHref(g.key)} className={`font-medium ${LINK}`}>{g.ref}</Link>
                <span>{g.name}</span>
                <span className={MUTED}>{fmtTs(g.receivedAt)}</span>
                <StagePill stage={g.stage} closedReason={g.closedReason} />
                {g.held && <Pill tone="warn">Held</Pill>}
                {g.shopId !== shopId && <span className={MUTED}>rerouted to {g.shopName ?? "another shop"}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {inquiries.length > 0 && (
        <Section title={`Inquiries (${inquiries.length})`}>
          <div className="space-y-5">
            {inquiries.map((i) => <InquiryCard key={i.id} inquiry={i} disabledReason={off} />)}
          </div>
        </Section>
      )}

      <Section title="Claims, submissions and updates" note="Reviewed in their own tabs; shown here for reference.">
        {claims.length + submissions.length + updates.length + ownerEdits.length === 0 ? (
          <p className={`text-sm ${MUTED}`}>None yet.</p>
        ) : (
          <ul className="text-sm">
            {claims.map((c) => (
              <Moderated
                key={c.id} what={`Claim by ${c.claimant_name}${c.claimant_role ? ` (${c.claimant_role})` : ""}`}
                date={c.created_at} status={c.review_status} href={`/admin/submissions?status=${c.review_status}#claims`}
              />
            ))}
            {submissions.map((s) => (
              <Moderated
                key={s.id} what="Shop submission" date={s.created_at} status={s.review_status}
                href={`/admin/submissions?status=${s.review_status}#submissions`}
              />
            ))}
            {updates.map((u) => (
              <Moderated
                key={u.id} what={`Update request from ${u.requester_name}`} date={u.created_at} status={u.review_status}
                href={`/admin/updates?status=${u.review_status}`}
              />
            ))}
            {ownerEdits.map((o) => (
              <Moderated
                key={o.id} what={o.kind === "identity_request" ? "Owner identity request" : "Owner edits"}
                date={o.created_at} status={o.review_status} href="/admin/owner-edits"
              />
            ))}
          </ul>
        )}
      </Section>

      <Notes
        notes={notesForShop(data, shopId)} target={{ shop_id: shopId }} disabledReason={off}
        trackerNotes={[row.pitch?.notes]}
      />

      <Section title="Timeline">
        <Timeline items={shopTimeline(timeline, shopId)} shops={data.shops} empty="Nothing recorded yet." />
      </Section>
    </div>
  )
}

function Moderated({ what, date, status, href }: { what: string; date: string; status: string; href: string }) {
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2 ${TR}`}>
      <span>{what}</span>
      <span className={MUTED}>{fmtTs(date)}</span>
      <Pill tone={status === "new" ? "warn" : "neutral"}>{status === "new" ? "waiting for review" : status}</Pill>
      <Link href={href} className={LINK}>Open tab</Link>
    </li>
  )
}

/** One line from the cold-outreach pipeline, which stays in its own tab. */
async function outreachFor(shopId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("outreach").select("status, touches, last_touch_at").eq("shop_id", shopId).maybeSingle()
  if (!data) return null
  const status = String(data.status).replace(/_/g, " ")
  return data.touches > 0 ? `${status}, ${data.touches} sent, last ${fmtTs(data.last_touch_at)}` : status
}
