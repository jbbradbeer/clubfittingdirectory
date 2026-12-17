import { STALE_DAYS, golferHref, preferredDateFlag, type GolferRow } from "@/lib/crm/leads"
import { shopHref, unlinkedHref, unlinkedRows } from "@/lib/crm/shops"
import type { CrmData } from "@/lib/crm/types"

export interface ActionItem {
  id: string
  group: string
  /** What it's about. Never a golfer's name: golfers are shown by ref. */
  label: string
  reason: string
  href: string
}

/** Everything waiting on the founder, each item linking to its record. */
export function needsAction(data: CrmData, golfers: GolferRow[], now: Date): ActionItem[] {
  const items: ActionItem[] = []
  const shopName = (id: string | null, fallback = "Unknown shop") => (id && data.shops.get(id)?.name) || fallback

  for (const g of golfers) {
    if (g.hidden) continue
    const reasons: string[] = []
    if (g.stage === "new") reasons.push("new request")
    if (g.held) reasons.push("held: shop used its free request")
    if (g.stale) reasons.push(`no activity for ${STALE_DAYS}+ days`)
    const date = preferredDateFlag(g, now)
    if (date) reasons.push(date)
    if (reasons.length === 0) continue
    items.push({
      id: g.key,
      group: "Golfer requests",
      label: `${g.ref} · ${shopName(g.shopId, g.shopName ?? "no shop matched")}`,
      reason: reasons.join(", "),
      href: golferHref(g.key),
    })
  }

  for (const c of data.claims.filter((c) => c.review_status === "new")) {
    items.push({
      id: `claim:${c.id}`, group: "Claims and submissions", label: shopName(c.shop_id),
      reason: "claim waiting for review", href: "/admin/submissions?status=new#claims",
    })
  }
  for (const s of data.submissions) {
    const pending = s.review_status === "new"
    const lost =
      s.review_status === "approved" && (!s.published_shop_id || !data.shops.has(s.published_shop_id))
    if (!pending && !lost) continue
    items.push({
      id: `submission:${s.id}`, group: "Claims and submissions", label: `${s.name} (${s.city}, ${s.state_code})`,
      reason: pending ? "new shop waiting for review" : "approved, but no listing is linked to it",
      href: `/admin/submissions?status=${pending ? "new" : "approved"}#submissions`,
    })
  }

  for (const u of data.updates.filter((u) => u.review_status === "new")) {
    items.push({
      id: `update:${u.id}`, group: "Shops", label: shopName(u.shop_id),
      reason: "listing update requested", href: shopHref(u.shop_id),
    })
  }
  for (const i of data.inquiries.filter((i) => i.status === "open" || i.status === "waiting")) {
    items.push({
      id: `inquiry:${i.id}`, group: "Shops", label: shopName(i.shop_id, i.shop_name),
      reason: `${i.kind} inquiry is ${i.status}${i.shop_id ? "" : ", and isn't linked to a listing"}`,
      href: i.shop_id ? shopHref(i.shop_id) : unlinkedHref("inquiry", i.id),
    })
  }

  for (const r of unlinkedRows(data)) {
    // Open and waiting inquiries are already listed above.
    if (r.kind === "inquiry" && (r.status === "open" || r.status === "waiting")) continue
    // A declined inquiry with no listing (e.g. Swingset) is finished: nothing left to do.
    if (r.kind === "inquiry" && r.status === "declined") continue
    items.push({
      id: `unlinked:${r.kind}:${r.id}`, group: "Tracker gaps", label: r.shopName,
      reason: `${r.kind} row isn't linked to a listing`, href: unlinkedHref(r.kind, r.id),
    })
  }
  const tracked = new Set(data.verifications.map((v) => v.shop_id))
  for (const s of data.shops.values()) {
    if (!s.claimed_at || tracked.has(s.id)) continue
    items.push({
      id: `untracked:${s.id}`, group: "Tracker gaps", label: s.name,
      reason: "claimed, but has no verification row in the tracker", href: shopHref(s.id),
    })
  }
  return items
}
