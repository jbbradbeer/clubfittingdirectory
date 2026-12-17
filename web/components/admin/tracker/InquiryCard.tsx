import { setInquiryStatus } from "@/app/admin/tracker/actions"
import { CrmForm } from "@/components/admin/tracker/CrmForms"
import { Field, MUTED, Pill, Select } from "@/components/admin/tracker/ui"
import { fmtTs } from "@/lib/crm/dates"
import { INQUIRY_STATUSES, labelOf, type InquiryRow } from "@/lib/crm/types"

const TONE = { open: "warn", waiting: "neutral", resolved: "good", declined: "bad" } as const

/** One shop inquiry with its status control. Server Component. */
export function InquiryCard({ inquiry: i, disabledReason }: { inquiry: InquiryRow; disabledReason?: string }) {
  const options = INQUIRY_STATUSES.filter((s) => s.value !== i.status)
  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium capitalize text-[var(--color-charcoal)]">{i.kind}</span>
        <Pill tone={TONE[i.status as keyof typeof TONE] ?? "neutral"}>{labelOf(INQUIRY_STATUSES, i.status)}</Pill>
        <span className={MUTED}>
          {i.received_at && `Received ${fmtTs(i.received_at)}`}
          {i.contact_name && ` from ${i.contact_name}`}
        </span>
      </div>
      {i.summary && <p className={`mt-1 ${MUTED}`}>{i.summary}</p>}
      {i.notes && <p className={`mt-1 ${MUTED}`}>Tracker note: {i.notes}</p>}
      <div className="mt-2">
        <CrmForm action={setInquiryStatus} fields={{ id: i.id }} submitLabel="Set status" disabledReason={disabledReason}>
          <Field label="Set to"><Select name="status" options={options} value={options[0].value} /></Field>
        </CrmForm>
      </div>
    </div>
  )
}
