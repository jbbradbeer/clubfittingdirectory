import Link from "next/link"
import { createAdminClient } from "@/lib/supabase/admin"
import { summarizeAllowance, type AllowanceRow } from "@/lib/leads/allowance-summary"
import { log } from "@/lib/logger"

/**
 * One free request per shop: who has used it, who pays, what's held.
 * Server component (service-role reads; nothing reaches the browser but the
 * rendered table). Lives on the Fitting Requests tab for now; once the
 * Tracker tab (PR #117) is merged, these three columns belong on its shop
 * rows instead.
 */
export async function AllowancePanel() {
  let rows: AllowanceRow[] = []
  let failed = false
  try {
    const supabase = createAdminClient()
    const [heldRes, shopsRes] = await Promise.all([
      supabase.from("fitting_requests").select("shop_id").eq("status", "held_payment").limit(1000),
      supabase
        .from("shops")
        .select("id, name, slug, listing_tier, verified_expires_at, free_request_used_at")
        .or("free_request_used_at.not.is.null,listing_tier.eq.featured")
        .limit(500),
    ])
    if (heldRes.error || shopsRes.error) throw heldRes.error ?? shopsRes.error
    rows = summarizeAllowance(shopsRes.data ?? [], (heldRes.data ?? []).map((r) => r.shop_id))
  } catch (e) {
    log.error("admin/allowance", "allowance lookup failed", { error: e })
    failed = true
  }

  const totalHeld = rows.reduce((n, r) => n + r.held, 0)
  return (
    <details className="mb-8 bg-white border border-[var(--color-border)] rounded-xl p-4" open={totalHeld > 0}>
      <summary className="cursor-pointer text-sm font-semibold text-[var(--color-charcoal)]">
        Free request allowance — {rows.filter((r) => r.freeUsed).length} used · {totalHeld} held
      </summary>
      {failed ? (
        <p className="mt-3 text-sm text-red-600">
          Could not load the allowance. Has migration 029 been applied?
        </p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--color-charcoal-light)]">No shop has used its free request yet.</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-[var(--color-charcoal-light)]">
              <th className="py-1 pr-3 font-medium">Shop</th>
              <th className="py-1 pr-3 font-medium">Free request used</th>
              <th className="py-1 pr-3 font-medium">Paid</th>
              <th className="py-1 font-medium">Held</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.shopId} className="border-t border-[var(--color-border)]">
                <td className="py-1.5 pr-3">
                  <Link href={`/listing/${r.slug}`} className="text-[var(--color-forest)] hover:underline">{r.name}</Link>
                </td>
                <td className="py-1.5 pr-3">{r.freeUsed ? "Yes" : "No"}</td>
                <td className="py-1.5 pr-3">{r.paid ? "Yes" : "No"}</td>
                <td className={`py-1.5 ${r.held > 0 ? "font-semibold text-amber-700" : ""}`}>{r.held}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  )
}
