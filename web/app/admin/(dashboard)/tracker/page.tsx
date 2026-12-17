import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { isAdmin } from "@/lib/admin-auth"
import { GolfersView } from "@/components/admin/tracker/GolfersView"
import { OverviewView } from "@/components/admin/tracker/OverviewView"
import { SeoPanel } from "@/components/admin/tracker/SeoPanel"
import { ShopsView } from "@/components/admin/tracker/ShopsView"
import { TRACKER_VIEWS, TrackerNav, type Query } from "@/components/admin/tracker/ui"

export const dynamic = "force-dynamic"

// Private founder data (golfer names/emails). Never index.
export const metadata: Metadata = {
  title: "Admin — Tracker",
  robots: { index: false, follow: false },
}

export default async function AdminTrackerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (!(await isAdmin())) redirect("/admin/login")
  const query: Query = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  )
  const view = TRACKER_VIEWS.find((v) => v.value === query.view)?.value ?? "overview"
  return (
    <div>
      <TrackerNav active={view} />
      {view === "overview" && <OverviewView />}
      {view === "golfers" && <GolfersView query={query} />}
      {view === "shops" && <ShopsView query={query} />}
      {view === "seo" && <SeoPanel />}
    </div>
  )
}
