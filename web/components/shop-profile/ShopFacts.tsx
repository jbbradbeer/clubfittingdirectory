import Link from "next/link"
import { ShieldCheck } from "lucide-react"
import { listingFactRows, ownerConfirmedSentence } from "@/lib/seo-content"
import type { Shop } from "@/types/shop"

/**
 * The fitting facts that lead a listing page. Every row reads straight from a
 * stored field and is left out when empty; the whole card disappears when there
 * is nothing on record. Rows render on ANY fitting signal, not only the
 * offers_fitting flag: ~100 shops have crawled prices or launch monitors while
 * the flag is still false.
 */
export function ShopFacts({ shop, ownerAttributes }: { shop: Shop; ownerAttributes: string[] }) {
  const rows = listingFactRows(shop)
  if (rows.length === 0) return null

  const onlyEstablished = rows.every((r) => r.label === "Established")
  const hasPrice = rows.some((r) => r.label === "Fitting price")
  const confirmed = ownerConfirmedSentence(ownerAttributes)

  return (
    <div>
      <h2 className="font-display text-xl font-semibold text-[var(--color-charcoal)] mb-4">
        {onlyEstablished ? "Shop Details" : "Club Fitting Details"}
      </h2>
      <div className="bg-white border border-[var(--color-border)] rounded-2xl shadow-card p-6">
        <dl className="divide-y divide-[var(--color-line)]">
          {rows.map(({ label, value, note }) => (
            <div key={label} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:gap-6">
              <dt className="text-sm text-[var(--color-charcoal-light)] sm:w-44 sm:shrink-0">{label}</dt>
              <dd className="text-sm font-semibold text-[var(--color-charcoal)]">
                {value}
                {note && <span className="font-normal text-[var(--color-charcoal-light)]"> ({note})</span>}
              </dd>
            </div>
          ))}
        </dl>

        {confirmed && (
          <p className="mt-4 flex items-start gap-2 border-t border-[var(--color-line)] pt-4 text-sm text-[var(--color-forest)]">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            {confirmed}
          </p>
        )}

        {/* Missing price = claim driver: owners add pricing via the claim
            funnel. Hidden once the shop is claimed. */}
        {!hasPrice && !onlyEstablished && !shop.claimed_at && (
          <p className="mt-4 border-t border-[var(--color-line)] pt-4 text-sm">
            <Link
              href={`/claim/${shop.slug}`}
              className="text-[var(--color-charcoal-light)] hover:text-[var(--color-forest)] transition-colors"
            >
              Own this shop?{" "}
              <span className="font-semibold text-[var(--color-forest)]">Add your fitting prices →</span>
            </Link>
          </p>
        )}
      </div>
    </div>
  )
}
