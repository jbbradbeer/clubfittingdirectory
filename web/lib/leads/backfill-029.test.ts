import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/* The 029 backfill: past requests count as the free one. Checked against the
   shops matched (read-only) on 2026-12-11; see the PR for the match list. */
const sql = readFileSync(path.resolve(__dirname, "../../supabase/029_one_free_request.sql"), "utf8")

const MANUAL_INTROS: Record<string, string> = {
  "24752313-dcd6-4d9e-bf60-be910e7a13ab": "Golfclubtec",
  "c1a01e2c-406e-4a70-883b-0ab47f5408ae": "Chris Cote's Performance Center",
  "1f30f124-9f27-48ff-a44f-919386c10b23": "Mk GOLF Tech",
  "e9d5e398-3bb7-4b68-86b0-32693d6d9254": "Westhaven",
  "897a8af2-02d0-42ef-8d47-835b6c784fbf": "PXG Scottsdale",
  "9eccd64f-5261-4559-bf9d-dfcc94f326cf": "Sportsplex At Turning Stone",
  "10c1b371-1d26-4ee0-8c06-935e768d8d99": "Barton Creek Fitting Studio",
  "cd04a31c-872f-4bf0-b3f7-bac1886750f9": "True Spec Golf - Jupiter",
  "cf94fb27-3dc5-40cf-8293-9d08f4666a88": "Haggin Oaks",
  "dfcc8ffb-e30b-433e-9436-823080bf8de0": "Carl Beaman GOLF Shop",
  "de4842eb-d375-4dc5-9910-a3ff860ab189": "Golf Mart - Seaside (tracker L05)",
  "99fe0034-3082-4b20-99b3-ee19bb1edca4": "Urban GOLF Performance (L05 original)",
}

describe("migration 029 backfill", () => {
  it("marks every shop with a past fitting request as used, without overwriting", () => {
    expect(sql).toMatch(/update public\.shops s\s+set free_request_used_at = fr\.first_at\s+from \(\s+select shop_id, min\(created_at\) as first_at\s+from public\.fitting_requests\s+where shop_id is not null/)
    expect(sql).toMatch(/s\.free_request_used_at is null/)
  })

  it("marks exactly the matched manual-intro shops", () => {
    const block = sql.slice(sql.indexOf("-- shops given a manual intro") >= 0 ? sql.indexOf("b) shops given") : 0)
    const ids = [...block.matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1])
    expect(new Set(ids)).toEqual(new Set(Object.keys(MANUAL_INTROS)))
    expect(ids).toHaveLength(Object.keys(MANUAL_INTROS).length)
  })

  it("adds the held status without dropping the existing ones", () => {
    expect(sql).toContain("check (status in ('new','contacted','booked','closed','held_payment'))")
    expect(sql).toContain("add column if not exists free_request_used_at timestamptz")
  })
})
