import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { linkTrackerRowToShop } from "@/app/admin/tracker/actions"
import { ShopPickForm } from "@/components/admin/tracker/CrmForms"
import { InquiryCard } from "@/components/admin/tracker/InquiryCard"
import {
  Facts, LoadErrors, MUTED, Notes, Pill, PitchPill, Section, Timeline, TrackerNav,
} from "@/components/admin/tracker/ui"
import { isAdmin } from "@/lib/admin-auth"
import { fmtDay } from "@/lib/crm/dates"
import { CRM_WRITES_OFF, crmWritesAllowed } from "@/lib/crm/guard"
import { loadCrm } from "@/lib/crm/load"
import { currentNotes, shopHref } from "@/lib/crm/shops"
import { entityTimeline } from "@/lib/crm/timeline"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Admin — Unlinked tracker row",
  robots: { index: false, follow: false },
}

/** An inquiry or verification row that has no listing, with a way to connect it. */
export default async function UnlinkedRowPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login")
  const { kind, id } = await params
  if (kind !== "inquiry" && kind !== "verification") notFound()

  const { data, timeline, errors } = await loadCrm()
  const inquiry = kind === "inquiry" ? data.inquiries.find((i) => i.id === id) : undefined
  const verification = kind === "verification" ? data.verifications.find((v) => v.id === id) : undefined
  const row = inquiry ?? verification
  if (!row) {
    // A failed load isn't a missing record.
    if (errors.length > 0) return <div><TrackerNav active="shops" /><LoadErrors errors={errors} /></div>
    notFound()
  }
  // Linked now (this is where the page lands after "Link to listing").
  if (row.shop_id) redirect(shopHref(row.shop_id))

  const off = crmWritesAllowed() ? undefined : CRM_WRITES_OFF
  return (
    <div>
      <TrackerNav active="shops" />
      <LoadErrors errors={errors} />

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-2xl text-[var(--color-charcoal)]">{row.shop_name}</h2>
        <Pill>Not linked to a listing</Pill>
      </div>

      <Section title={kind === "inquiry" ? "Inquiry" : "Verification row"}>
        {inquiry && <InquiryCard inquiry={inquiry} disabledReason={off} />}
        {verification && (
          <div className="space-y-4 text-sm">
            <p className="flex gap-2">
              <PitchPill status={verification.status} />
              {verification.do_not_pitch && <Pill tone="bad">Do not pitch</Pill>}
            </p>
            <Facts
              rows={[
                ["Pitched", verification.pitched_at && fmtDay(verification.pitched_at)],
                ["Verified", verification.verified_at && fmtDay(verification.verified_at)],
                ["Declined", verification.declined_at && fmtDay(verification.declined_at)],
                ["Tracker note", verification.notes],
              ]}
            />
          </div>
        )}
      </Section>

      <Section title="Link to listing" note="Only active listings can be found here." scroll={false}>
        <ShopPickForm action={linkTrackerRowToShop} fields={{ kind, id }} submitLabel="Link to listing" disabledReason={off} />
      </Section>

      {inquiry ? (
        <Notes
          notes={currentNotes(data.notes).filter((n) => n.inquiry_id === id)}
          target={{ inquiry_id: id }} disabledReason={off}
        />
      ) : (
        <p className={`mt-6 text-sm ${MUTED}`}>Link this row to a listing to add notes or change its pitch status.</p>
      )}

      <Section title="Timeline">
        <Timeline items={entityTimeline(timeline, id)} shops={data.shops} empty="Nothing recorded yet." />
      </Section>
    </div>
  )
}
