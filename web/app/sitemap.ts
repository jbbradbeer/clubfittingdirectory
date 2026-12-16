import type { MetadataRoute } from "next"
import { buildSitemap } from "@/lib/sitemap"
import { GOOGLE_CORE_ONLY } from "@/lib/index-policy"

/* /sitemap.xml — rebuilt on every shop change (app/api/revalidate), and at most
   hourly otherwise. */
export const revalidate = 3600

export default function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap(GOOGLE_CORE_ONLY)
}
