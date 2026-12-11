/**
 * In-memory stand-in for the service-role Supabase client, for unit tests.
 * Covers the query-builder calls the lead code makes. Nested joins are plain
 * nested objects on the row (e.g. lead.shops), as the real client returns.
 * Not a test file itself (vitest only picks up *.test.ts).
 */
type Row = Record<string, unknown>
export const memDb: Record<string, Row[]> = {}
export const memState: { failTable: string | null; unique: Record<string, string> } = {
  failTable: null,
  // table → column that must be unique (insert returns 23505 on a repeat)
  unique: { shop_payments: "stripe_session_id" },
}
let seq = 0

export function resetMemDb(tables: Record<string, Row[]> = {}) {
  for (const k of Object.keys(memDb)) delete memDb[k]
  for (const [k, v] of Object.entries(tables)) memDb[k] = v
  memState.failTable = null
}

const val = (r: Row, k: string): unknown =>
  k.split(".").reduce<unknown>((o, p) => (o as Row | null)?.[p], r) ?? null

export function memClient() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = []
      let patch: Row | null = null
      let inserted: Row | null = null
      let insertError: { code: string; message: string } | null = null
      let del = false
      const run = () => {
        if (memState.failTable === table) return { data: null, error: { message: "down" }, count: null }
        if (insertError) return { data: null, error: insertError, count: null }
        if (inserted) return { data: [{ ...inserted }], error: null, count: 1 }
        const rows = (memDb[table] ??= [])
        const hit = rows.filter((r) => filters.every((f) => f(r)))
        if (patch) hit.forEach((r) => Object.assign(r, patch))
        if (del) memDb[table] = rows.filter((r) => !hit.includes(r))
        return { data: hit.map((r) => ({ ...r })), error: null, count: hit.length }
      }
      const q: Record<string, unknown> = {}
      const add = (f: (r: Row) => boolean) => { filters.push(f); return q }
      Object.assign(q, {
        select: () => q,
        update: (p: Row) => { patch = p; return q },
        delete: () => { del = true; return q },
        insert: (p: Row) => {
          if (memState.failTable === table) return q
          const rows = (memDb[table] ??= [])
          const col = memState.unique[table]
          if (col && rows.some((r) => r[col] === p[col])) {
            insertError = { code: "23505", message: "duplicate" }
          } else {
            inserted = { id: `${table}-${++seq}`, status: "new", ...p }
            rows.push(inserted)
          }
          return q
        },
        eq: (k: string, v: unknown) => add((r) => val(r, k) === v),
        neq: (k: string, v: unknown) => add((r) => val(r, k) !== v),
        is: (k: string, v: unknown) => add((r) => val(r, k) === v),
        not: (k: string) => add((r) => val(r, k) !== null),
        in: (k: string, vs: unknown[]) => add((r) => vs.includes(val(r, k))),
        gte: (k: string, v: string) => add((r) => val(r, k) !== null && String(val(r, k)) >= v),
        lt: (k: string, v: number) => add((r) => Number(val(r, k) ?? 0) < v),
        ilike: (k: string, v: string) =>
          add((r) => String(val(r, k) ?? "").toLowerCase() === v.replace(/\\(.)/g, "$1").toLowerCase()),
        or: () => q, order: () => q, limit: () => q, range: () => q,
        single: async () => {
          const { data, error } = run()
          return data?.length === 1 ? { data: data[0], error: null } : { data: null, error: error ?? { message: "none" } }
        },
        maybeSingle: async () => {
          const { data, error } = run()
          return { data: data?.[0] ?? null, error }
        },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
      })
      return q
    },
  }
}
