import { describe, expect, it } from "vitest"
import { coreCities, coreStates, nearestCoreCities, pickNearby } from "@/lib/core-places"

const claimed = { claimed_at: "2026-09-01" } // always a core listing
const row = (slug: string, city: string, state_code: string, lat?: number, lng?: number) =>
  ({ ...claimed, slug, city, state_code, latitude: lat ?? null, longitude: lng ?? null })

const rows = [
  row("a", "Austin", "TX"),
  row("b", "Austin", "TX", 30.27, -97.74),
  row("c", "Dallas", "TX", 32.78, -96.8),
  row("d", "Dallas", "TX", 32.79, -96.8),
  row("e", "Dallas", "TX", 32.8, -96.8),
  row("f", "Houston", "TX", 29.76, -95.37),
  row("g", "Houston", "TX", 29.77, -95.37),
  row("h", "Waco", "TX", 31.55, -97.15),
  { ...row("weak", "Waco", "TX"), claimed_at: null },
]

describe("core places", () => {
  it("lists only core cities, biggest first, with the first known position", () => {
    expect(coreCities(rows).map((c) => [c.slug, c.count])).toEqual([["dallas-tx", 3], ["austin-tx", 2], ["houston-tx", 2]])
    expect(coreCities(rows)[1]).toMatchObject({ name: "Austin", stateCode: "TX", lat: 30.27, lng: -97.74 })
  })
  it("lists only core states, by full name", () => {
    expect(coreStates([...rows, row("ok", "Tulsa", "OK")])).toEqual([{ name: "Texas", stateCode: "TX", count: 8 }])
  })
})

describe("nearestCoreCities", () => {
  it("sorts by distance and leaves out the page's own city", () => {
    const from = { slug: "austin-tx", lat: 30.27, lng: -97.74 }
    expect(nearestCoreCities(coreCities(rows), from).map((c) => c.slug)).toEqual(["houston-tx", "dallas-tx"])
  })
  it("keeps the biggest-first order when the city can't be placed", () => {
    const from = { slug: "waco-tx", lat: null, lng: null }
    expect(nearestCoreCities(coreCities(rows), from).map((c) => c.slug)).toEqual(["dallas-tx", "austin-tx", "houston-tx"])
  })
})

describe("pickNearby", () => {
  const at = (...miles: number[]) => miles.map((distanceMi) => ({ distanceMi }))
  it("shows up to six inside the metro", () => {
    expect(pickNearby(at(1, 2, 3, 4, 5, 6, 7, 40))).toEqual(at(1, 2, 3, 4, 5, 6))
    expect(pickNearby(at(1, 2, 3, 4, 40, 50))).toEqual(at(1, 2, 3, 4))
  })
  it("tops a thin metro up to four with the next closest", () => {
    expect(pickNearby(at(1, 30, 40, 50, 55))).toEqual(at(1, 30, 40, 50))
    expect(pickNearby(at(58))).toEqual(at(58))
  })
})
