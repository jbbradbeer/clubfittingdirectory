#!/usr/bin/env node
/**
 * Checks that every URL in /sitemap.xml really is indexable on a running site:
 * answers 200 (a redirect counts as a failure), names itself as canonical, and
 * carries no noindex.
 *
 *   node scripts/check-sitemap.mjs https://clubfittingdirectory.com
 *   node scripts/check-sitemap.mjs https://<preview>.vercel.app
 *
 * The sitemap always lists live-site URLs; they are fetched from the base you
 * pass, and the canonical is compared with the original live URL.
 * For a protected preview, set VERCEL_AUTOMATION_BYPASS_SECRET in the shell.
 * Exits 1 when anything is wrong.
 */
const CONCURRENCY = 8
const TIMEOUT_MS = 30_000

const arg = process.argv[2]
if (!arg) {
  console.error("Usage: node scripts/check-sitemap.mjs <base-url>")
  process.exit(2)
}
const base = new URL(arg).origin
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
const headers = {
  "user-agent": "sitemap-check",
  ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
}

// Vercel stamps "X-Robots-Tag: noindex" on every preview response, so on those
// hosts the header says nothing about the page.
const ignoreHeader = new URL(base).hostname.endsWith(".vercel.app")

const get = (url) => fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) })
const decode = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))
  return m ? decode(m[1] ?? m[2]) : null
}
// "https://site.com" and "https://site.com/" are the same URL.
const normalize = (url) => new URL(url).href

async function problemsFor(loc) {
  const { pathname, search } = new URL(loc)
  const res = await get(`${base}${pathname}${search}`)
  if (res.status !== 200) {
    const to = res.headers.get("location")
    return [`status ${res.status}${to ? ` -> ${to}` : ""}`]
  }
  const problems = []
  const header = res.headers.get("x-robots-tag")
  if (!ignoreHeader && header && /noindex|none/i.test(header)) problems.push(`X-Robots-Tag: ${header}`)

  const html = await res.text()
  for (const tag of html.match(/<meta\s[^>]*>/gi) ?? []) {
    const name = attr(tag, "name")?.toLowerCase()
    const content = attr(tag, "content") ?? ""
    if ((name === "robots" || name === "googlebot") && /noindex|none/i.test(content)) {
      problems.push(`meta ${name}: ${content}`)
    }
  }
  const canonicals = (html.match(/<link\s[^>]*>/gi) ?? [])
    .filter((tag) => attr(tag, "rel")?.toLowerCase() === "canonical")
    .map((tag) => attr(tag, "href"))
  if (canonicals.length !== 1) problems.push(`${canonicals.length} canonical tags`)
  else if (!canonicals[0] || normalize(canonicals[0]) !== normalize(loc)) problems.push(`canonical is ${canonicals[0]}`)
  return problems
}

const sitemap = await get(`${base}/sitemap.xml`)
if (sitemap.status !== 200) {
  console.error(`${base}/sitemap.xml answered ${sitemap.status}`)
  process.exit(1)
}
const locs = [...(await sitemap.text()).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => decode(m[1]))
if (locs.length === 0) {
  console.error("The sitemap lists no URLs")
  process.exit(1)
}
console.log(`Checking ${locs.length} URLs on ${base}`)
if (ignoreHeader) console.log("Preview host: ignoring X-Robots-Tag, which Vercel adds to every response")

let next = 0
let failures = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < locs.length) {
      const loc = locs[next++]
      const problems = await problemsFor(loc).catch((e) => [`request failed: ${e.message}`])
      if (problems.length === 0) continue
      failures++
      console.log(`FAIL ${loc}\n     ${problems.join("\n     ")}`)
    }
  }),
)
console.log(failures === 0 ? "All good" : `${failures} of ${locs.length} URLs have problems`)
process.exit(failures === 0 ? 0 : 1)
