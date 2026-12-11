import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BadgeCheck, MapPin } from "lucide-react"
import { createAdminClient } from "@/lib/supabase/admin"
import { alreadyFeaturedMessage, verifyFeaturedToken } from "@/lib/featured-link"
import { PlanSelector } from "@/components/submit/PlanSelector"
import { FEATURED_PERKS } from "@/lib/plans"

export const metadata: Metadata = {
  title: "Go Featured — Club Fitting Directory",
  robots: { index: false, follow: false },
}
export const dynamic = "force-dynamic"

/**
 * One-click Featured payment for a shop, from the held-request upgrade email.
 * The token is signed (lib/featured-link.ts); a bad one is a plain 404. No
 * claim is needed, and paying does not claim the listing or give the payer
 * owner access.
 */
export default async function FeaturedLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const shopId = verifyFeaturedToken(token)
  if (!shopId) notFound()

  const { data: shop } = await createAdminClient()
    .from("shops")
    .select("id, name, slug, city, state_code, status, listing_tier, verified_expires_at, verified_plan")
    .eq("id", shopId)
    .eq("status", "active")
    .maybeSingle()
  if (!shop) notFound()
  const already = alreadyFeaturedMessage(shop)

  return (
    <section className="bg-[var(--color-ivory)] min-h-screen py-14">
      <div className="max-w-xl mx-auto px-4 sm:px-6">
        <p className="section-label mb-3">Featured</p>
        <h1 className="font-display text-3xl sm:text-4xl text-[var(--color-charcoal)]">{shop.name}</h1>
        <p className="mt-2 flex items-center gap-1.5 text-[var(--color-charcoal-light)]">
          <MapPin size={16} className="text-[var(--color-gold)]" />
          {shop.city}, {shop.state_code}
          <Link href={`/listing/${shop.slug}`} className="ml-2 text-sm text-[var(--color-forest)] hover:underline">
            View the listing →
          </Link>
        </p>

        <div className="mt-8 relative overflow-hidden bg-white border border-[var(--color-border)] rounded-2xl shadow-card">
          <span aria-hidden="true" className="block h-1 w-full bg-[var(--color-forest)]" />
          <div className="p-6 sm:p-8">
            {already ? (
              <p className="text-[var(--color-charcoal-light)] leading-relaxed">{already}</p>
            ) : (
              <>
                <h2 className="font-display text-2xl text-[var(--color-charcoal)]">Go Featured</h2>
                <p className="mt-1 text-sm text-[var(--color-charcoal-light)]">
                  $49/month or $499/year. A golfer is waiting on a fitting request for this shop; we send the details as soon as payment goes through.
                </p>
                <ul className="mt-6 space-y-3">
                  {FEATURED_PERKS.map((p) => (
                    <li key={p.short} className="flex gap-2.5 text-sm text-[var(--color-charcoal)] leading-relaxed">
                      <BadgeCheck size={18} className="text-[var(--color-forest)] shrink-0 mt-0.5" />
                      {p.short}
                    </li>
                  ))}
                </ul>
                <div className="mt-8">
                  <PlanSelector token={token} />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
