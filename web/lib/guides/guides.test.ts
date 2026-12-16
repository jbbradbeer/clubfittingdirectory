import { describe, expect, it } from "vitest"
import { getAllGuides, guideTitle } from "@/lib/guides"
import type { GuideBlock, Inline, RichText } from "@/lib/guides/types"
import { isCoreGuide } from "@/lib/index-policy"
import { SHOP_TYPES } from "@/lib/shop-types"

const guides = getAllGuides()

describe("guide titles", () => {
  // guideTitle() is the exact value the page renders (absolute, no suffix).
  it.each(guides.map((g) => [g.slug, guideTitle(g).absolute]))("%s fits in 60 characters", (_, title) => {
    expect(title.length, title).toBeLessThanOrEqual(60)
  })
  it("covers the core guides, and no two titles are the same", () => {
    expect(guides.filter((g) => isCoreGuide(g.slug)).length).toBeGreaterThan(0)
    expect(new Set(guides.map((g) => guideTitle(g).absolute)).size).toBe(guides.length)
  })
})

describe("guide links", () => {
  const spans = (text: RichText): Inline[] => (Array.isArray(text) ? text : [text])
  const inline = (block: GuideBlock): Inline[] => {
    if (block.type === "paragraph" || block.type === "callout") return spans(block.text)
    return block.type === "list" ? block.items.flatMap(spans) : []
  }
  it("guide and category links point at pages that exist", () => {
    const valid = new Set([
      ...guides.map((g) => `/guides/${g.slug}`),
      ...SHOP_TYPES.map((t) => `/category/${t.slug}`),
    ])
    for (const guide of guides) {
      const hrefs = [
        ...guide.blocks.flatMap(inline).flatMap((s) => (typeof s === "string" ? [] : [s.href])),
        ...guide.related.map((r) => r.href),
      ].filter((href) => /^\/(guides|category)\//.test(href))
      for (const href of hrefs) expect(valid.has(href.split("#")[0]), `${guide.slug}: ${href}`).toBe(true)
    }
  })
})
