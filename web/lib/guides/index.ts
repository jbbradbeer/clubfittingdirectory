import type { Guide } from "@/lib/guides/types"
import { golfClubFittingGuide } from "@/lib/guides/golf-club-fitting"
import { golfClubFittingCostGuide } from "@/lib/guides/golf-club-fitting-cost"
import { isGolfClubFittingWorthItGuide } from "@/lib/guides/is-golf-club-fitting-worth-it"
import { golfClubFittingChartGuide } from "@/lib/guides/golf-club-fitting-chart"
import { whereToGetFittedGuide } from "@/lib/guides/where-to-get-fitted-for-golf-clubs"
import { stateOfClubFitting2026 } from "@/lib/guides/state-of-club-fitting-2026"
import { howToChooseAClubFitterGuide } from "@/lib/guides/how-to-choose-a-club-fitter"
import { clubChampionVsIndependentGuide } from "@/lib/guides/club-champion-vs-independent-fitter"
import { golfClubRepairCostGuide } from "@/lib/guides/golf-club-repair-cost"
import { whatToExpectAtAGolfClubFittingGuide } from "@/lib/guides/what-to-expect-at-a-golf-club-fitting"
import { onlineGolfClubFittingGuide } from "@/lib/guides/online-golf-club-fitting"
import { customGolfClubFittingGuide } from "@/lib/guides/custom-golf-club-fitting"
import { driverFittingGuide } from "@/lib/guides/driver-fitting"
import { ironFittingGuide } from "@/lib/guides/iron-fitting"
import { lessonsOrFittingFirstGuide } from "@/lib/guides/lessons-or-fitting-first"
import { clubFittingForBeginnersGuide } from "@/lib/guides/club-fitting-for-beginners"
import { shaftFittingGuide } from "@/lib/guides/shaft-fitting"
import { kickPointGuide } from "@/lib/guides/kick-point"
import { lieAngleGuide } from "@/lib/guides/lie-angle"
import { golfClubLoftGuide } from "@/lib/guides/golf-club-loft"
import { swingWeightGuide } from "@/lib/guides/swing-weight"
import { golfClubMoiGuide } from "@/lib/guides/golf-club-moi"
import { launchMonitorsGuide } from "@/lib/guides/launch-monitors"
import { golfGripSizeGuide } from "@/lib/guides/golf-grip-size"
import { golfShaftFlexGuide } from "@/lib/guides/golf-shaft-flex"
import { putterFittingGuide } from "@/lib/guides/putter-fitting"
import { fittingExistingClubsGuide } from "@/lib/guides/fitting-existing-clubs"
import { wedgeFittingGuide } from "@/lib/guides/wedge-fitting"
import { pingFittingGuide } from "@/lib/guides/ping-fitting"
import { indoorVsOutdoorFittingGuide } from "@/lib/guides/indoor-vs-outdoor-fitting"
import { golfGripSizeChartGuide } from "@/lib/guides/golf-grip-size-chart"
import { seniorGolfClubFittingGuide } from "@/lib/guides/golf-club-fitting-for-seniors"
import { womenGolfClubFittingGuide } from "@/lib/guides/golf-club-fitting-for-women"
import { leftHandedGolfClubFittingGuide } from "@/lib/guides/golf-club-fitting-for-left-handed-golfers"
import { howOftenToGetFittedGuide } from "@/lib/guides/how-often-to-get-fitted-for-golf-clubs"
import { highHandicapperGolfClubFittingGuide } from "@/lib/guides/golf-club-fitting-for-high-handicappers"
import { howLongDoesAGolfClubFittingTakeGuide } from "@/lib/guides/how-long-does-a-golf-club-fitting-take"
import { howToPrepareForAGolfClubFittingGuide } from "@/lib/guides/how-to-prepare-for-a-golf-club-fitting"
import { juniorGolfClubFittingGuide } from "@/lib/guides/junior-golf-club-fitting"
import { taylorMadeFittingGuide } from "@/lib/guides/taylormade-fitting"
import { callawayFittingGuide } from "@/lib/guides/callaway-fitting"
import { titleistFittingGuide } from "@/lib/guides/titleist-fitting"
import { hybridFittingGuide } from "@/lib/guides/hybrid-fitting"
import { golfClubRegrippingGuide } from "@/lib/guides/golf-club-regripping"
import { mizunoFittingGuide } from "@/lib/guides/mizuno-fitting"
import { fullBagFittingGuide } from "@/lib/guides/full-bag-fitting"
import { golfBallFittingGuide } from "@/lib/guides/golf-ball-fitting"
import { golfClubReshaftingGuide } from "@/lib/guides/golf-club-reshafting"
import { srixonClevelandFittingGuide } from "@/lib/guides/srixon-cleveland-fitting"
import { loftLieAdjustmentGuide } from "@/lib/guides/loft-lie-adjustment"

/* ─────────────────────────────────────────────────────────
   GUIDE REGISTRY — the single source of truth for the Content
   Hub. The hub index, the [slug] route, and the sitemap all
   read from here, so adding an article is a one-line change:
   write the content file, then add it to this array.

   Order matters: the pillar should come first, then spokes in
   priority order (it controls the order shown on /guides).
   ───────────────────────────────────────────────────────── */
export const GUIDES: Guide[] = [
  golfClubFittingGuide,
  golfClubFittingCostGuide,
  isGolfClubFittingWorthItGuide,
  golfClubFittingChartGuide,
  whereToGetFittedGuide,
  stateOfClubFitting2026,
  howToChooseAClubFitterGuide,
  clubChampionVsIndependentGuide,
  golfClubRepairCostGuide,
  whatToExpectAtAGolfClubFittingGuide,
  onlineGolfClubFittingGuide,
  customGolfClubFittingGuide,
  driverFittingGuide,
  ironFittingGuide,
  // Question-form spokes (2026-07-30 — keyword-map backlog #11, #14). The
  // exact question shapes that trigger AI answers; honest non-salesy answers.
  lessonsOrFittingFirstGuide,
  clubFittingForBeginnersGuide,
  // Fitting Glossary cluster (competitor-derived, 2026-07-29 —
  // tasks/keyword-strategy-2026-07.md). shaft-fitting is the volume leader.
  shaftFittingGuide,
  lieAngleGuide,
  golfClubLoftGuide,
  swingWeightGuide,
  kickPointGuide,
  golfClubMoiGuide,
  launchMonitorsGuide,
  golfGripSizeGuide,
  // Shaft flex chart + what-flex-do-I-need guide (2026-08-03 — keyword-map #12)
  golfShaftFlexGuide,
  // Club-by-Club guides (2026-08-10 — keyword-map #13)
  putterFittingGuide,
  // Smart-golfer strategy spokes (2026-08-10 — keyword-map #15)
  fittingExistingClubsGuide,
  // Club-by-Club + brand-specific guides (2026-08-17 — keyword-map #16, #17)
  wedgeFittingGuide,
  pingFittingGuide,
  // Venue / environment guide (2026-08-24 — keyword-map #18)
  indoorVsOutdoorFittingGuide,
  // Grip size chart — chart-intent companion to golf-grip-size glossary (2026-08-24 — keyword-map #19)
  golfGripSizeChartGuide,
  // Persona spoke: senior golfers (2026-08-31 — keyword-map #20)
  seniorGolfClubFittingGuide,
  // Persona spoke: women golfers (2026-09-07 — keyword-map #21)
  womenGolfClubFittingGuide,
  // Persona spoke: left-handed golfers (2026-09-14 — keyword-map #22)
  leftHandedGolfClubFittingGuide,
  // Fitting strategy spoke: how often to refit (2026-09-14 — keyword-map #23)
  howOftenToGetFittedGuide,
  // Before-your-fitting spoke: how long does it take (2026-09-14 — keyword-map #24)
  howLongDoesAGolfClubFittingTakeGuide,
  // Persona spoke: high handicappers (2026-09-14 — keyword-map #25)
  highHandicapperGolfClubFittingGuide,
  // Before-your-fitting spoke: how to prepare (2026-09-14 — keyword-map #26)
  howToPrepareForAGolfClubFittingGuide,
  // Persona spoke: junior golfers (2026-09-14 — keyword-map #27)
  juniorGolfClubFittingGuide,
  // Brand-specific fitting guides: TaylorMade + Callaway (2026-09-21 — keyword-map #28, #29)
  taylorMadeFittingGuide,
  callawayFittingGuide,
  // Brand-specific fitting guide: Titleist (2026-09-28 — keyword-map #30)
  titleistFittingGuide,
  // Club-by-Club: hybrid and fairway wood fitting (2026-09-28 — keyword-map #31)
  hybridFittingGuide,
  // Repair cluster: regripping guide (2026-10-05 — keyword-map #32)
  golfClubRegrippingGuide,
  // Brand-specific fitting guide: Mizuno + Shaft Optimizer (2026-10-12 — keyword-map #33)
  mizunoFittingGuide,
  // Fitting strategy: full bag vs. single-club decision guide (2026-10-12 — keyword-map #34)
  fullBagFittingGuide,
  // Buying guide: golf ball fitting — when it's worth it and how it works (2026-10-26 — keyword-map #35)
  golfBallFittingGuide,
  // Repair cluster: reshafting guide — cost, when to do it, reshaft vs. buy new (2026-10-26 — keyword-map #36)
  golfClubReshaftingGuide,
  // Brand-specific fitting guide: Srixon + Cleveland (2026-11-09 — keyword-map #37)
  srixonClevelandFittingGuide,
  // Repair cluster: loft and lie adjustment — cost, forged vs. cast, warranty risks (2026-11-09 — keyword-map #38)
  loftLieAdjustmentGuide,
]

/** The <title> exactly as rendered. Absolute, like the state and city pages: the
    layout's "| Club Fitting Directory" suffix costs 25 of the ~60 characters
    Google shows, and pushed nearly every guide title past the cut. */
export function guideTitle(guide: Guide): { absolute: string } {
  return { absolute: guide.metaTitle }
}

export function getAllGuides(): Guide[] {
  return GUIDES
}

export function getGuideBySlug(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug)
}

export function getAllGuideSlugs(): { slug: string }[] {
  return GUIDES.map((g) => ({ slug: g.slug }))
}
