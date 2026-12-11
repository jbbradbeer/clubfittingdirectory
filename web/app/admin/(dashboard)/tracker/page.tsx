import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { isAdmin } from "@/lib/admin-auth"
import { TrackerPanel } from "@/components/admin/TrackerPanel"

export const dynamic = "force-dynamic"

// Private founder data (golfer names/emails). Never index.
export const metadata: Metadata = {
  title: "Admin — Tracker",
  robots: { index: false, follow: false },
}

export default async function AdminTrackerPage() {
  if (!(await isAdmin())) redirect("/admin/login")
  return <TrackerPanel />
}
