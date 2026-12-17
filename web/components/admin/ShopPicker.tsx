"use client"

import { useEffect, useRef, useState } from "react"
import { Search, X } from "lucide-react"

/**
 * Type a shop name or city, pick from the dropdown. Uses the same /api/search
 * endpoint as the public site, so only active listings appear. Debounced 250ms.
 * Choosing a shop saves nothing; the parent shows its own button (children)
 * beside the chosen shop.
 */
export type ShopSuggestion = { slug: string; name: string; city: string; state_code: string }

export function ShopPicker({
  selected,
  onSelect,
  children,
}: {
  selected: ShopSuggestion | null
  onSelect: (shop: ShopSuggestion | null) => void
  children?: React.ReactNode
}) {
  const [q, setQ] = useState("")
  const [suggestions, setSuggestions] = useState<ShopSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  function onType(value: string) {
    setQ(value)
    onSelect(null)
    if (debounce.current) clearTimeout(debounce.current)
    if (value.trim().length < 2) {
      setSuggestions([])
      setOpen(false)
      return
    }
    debounce.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(value)}`)
        const data = await res.json().catch(() => ({}))
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
        setOpen(true)
      } catch {
        setSuggestions([])
      }
    }, 250)
  }

  useEffect(() => () => {
    if (debounce.current) clearTimeout(debounce.current)
  }, [])

  if (selected) {
    return (
      <div className="flex flex-wrap items-center gap-2 max-w-xl">
        <span className="inline-flex items-center gap-1.5 px-3 py-2 text-sm bg-[var(--color-forest-tint)] border border-[var(--color-forest)] rounded-lg text-[var(--color-charcoal)]">
          <span className="font-medium">{selected.name}</span>
          <span className="text-[var(--color-charcoal-light)]">
            — {selected.city}, {selected.state_code}
          </span>
          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-label="Clear selection"
            className="ml-1 text-[var(--color-charcoal-light)] hover:text-[var(--color-charcoal)] cursor-pointer"
          >
            <X size={14} />
          </button>
        </span>
        {children}
      </div>
    )
  }

  return (
    <div className="relative max-w-md">
      <Search
        size={15}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-charcoal-light)]"
      />
      <input
        value={q}
        onChange={(e) => onType(e.target.value)}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        aria-label="Search shop by name or city"
        placeholder="Search shop by name or city…"
        className="w-full pl-9 pr-3 py-2 text-sm border border-[var(--color-border)] rounded-lg focus:outline-none focus:border-[var(--color-forest)]"
      />
      {open && suggestions.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full bg-white border border-[var(--color-border)] rounded-lg shadow-card overflow-hidden">
          {suggestions.map((s) => (
            <li key={s.slug}>
              <button
                type="button"
                onClick={() => {
                  onSelect(s)
                  setOpen(false)
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-[var(--color-cream)] cursor-pointer"
              >
                <span className="font-medium text-[var(--color-charcoal)]">{s.name}</span>
                <span className="text-[var(--color-charcoal-light)]">
                  {" "}
                  — {s.city}, {s.state_code}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
