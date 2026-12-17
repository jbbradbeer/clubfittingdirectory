import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pingIndexNow } from "@/lib/indexnow"

const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("pingIndexNow", () => {
  it.each(["preview", "development", undefined])("never pings when VERCEL_ENV is %s", async (env) => {
    vi.stubEnv("VERCEL_ENV", env)
    await pingIndexNow(["/listing/a"])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("pings absolute live URLs in production", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    await pingIndexNow(["/listing/a"])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body)).urlList).toEqual(["https://clubfittingdirectory.com/listing/a"])
  })

  it("skips an empty list", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    await pingIndexNow([])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
