import Link from "next/link"
import { SectionHeader } from "@/components/ui/SectionHeader"
import { ChipLink } from "@/components/ui/ChipLink"
import { getCorePlaces } from "@/lib/supabase/queries/shops"
import { expandCityName } from "@/lib/seo-content"
import { logQueryError } from "@/lib/utils"

const COST_GUIDE = "golf-club-fitting-cost"
const MAX_CITIES = 12
const MAX_STATES = 8

/**
 * Links a guide to the directory's strongest city and state pages. The places
 * come from the index policy (core cities/states only), so a guide never sends
 * Google to a page we hide from it. No counts are shown: guides rebuild monthly
 * and a number would go stale.
 */
export async function FindAFitter({ guideSlug }: { guideSlug: string }) {
  const { cities, states } = await getCorePlaces().catch((e) =>
    logQueryError("guide getCorePlaces", e, { cities: [], states: [] }),
  )

  return (
    <section className="bg-[var(--color-ivory)] py-14">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <SectionHeader title="Find a fitter" centered={false} />
        {cities.length > 0 && (
          <>
            <p className="mt-4 text-[var(--color-charcoal-light)]">
              Cities with the most detailed fitter listings in the directory:
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {cities.slice(0, MAX_CITIES).map((c) => (
                <ChipLink key={c.slug} href={`/city/${c.slug}`} label={`${expandCityName(c.name)}, ${c.stateCode}`} />
              ))}
            </div>
          </>
        )}
        {states.length > 0 && (
          <>
            <p className="mt-6 text-[var(--color-charcoal-light)]">And by state:</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {states.slice(0, MAX_STATES).map((s) => (
                <ChipLink key={s.stateCode} href={`/state/${s.stateCode.toLowerCase()}`} label={s.name} />
              ))}
            </div>
          </>
        )}
        <ul className="mt-6 space-y-2 font-semibold text-[var(--color-forest)]">
          <li>
            <Link href="/category/club-fitters" className="hover:underline">
              Compare club fitters across the US &rarr;
            </Link>
          </li>
          {guideSlug !== COST_GUIDE && (
            <li>
              <Link href={`/guides/${COST_GUIDE}`} className="hover:underline">
                What a golf club fitting costs &rarr;
              </Link>
            </li>
          )}
        </ul>
      </div>
    </section>
  )
}
