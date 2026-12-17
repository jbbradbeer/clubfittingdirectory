"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { BadgeCheck, Loader2 } from "lucide-react"
import { activateFeatured } from "@/app/admin/actions"
import { ShopPicker, type ShopSuggestion } from "@/components/admin/ShopPicker"
import type { PlanKey } from "@/lib/plans"

/**
 * Featured activation via search — replaces the old paste-a-slug input.
 * Pick a shop (ShopPicker), choose the plan, activate.
 */
export function ShopSearchSelect() {
  const [selected, setSelected] = useState<ShopSuggestion | null>(null)
  const [plan, setPlan] = useState<PlanKey>("annual")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [activated, setActivated] = useState("")
  const [pickerKey, setPickerKey] = useState(0) // bumping it clears the search box
  const router = useRouter()

  async function activate() {
    if (!selected) return
    setBusy(true)
    setError("")
    setActivated("")
    const fd = new FormData()
    fd.set("slug", selected.slug)
    fd.set("plan", plan)
    const result = await activateFeatured(fd)
    setBusy(false)
    if (result && "error" in result && result.error) {
      setError(result.error)
      return
    }
    setActivated(selected.name)
    setSelected(null)
    setPickerKey((k) => k + 1)
    router.refresh()
  }

  return (
    <div className="mt-4">
      <ShopPicker
        key={pickerKey}
        selected={selected}
        onSelect={(shop) => {
          setSelected(shop)
          if (shop) setActivated("")
        }}
      >
        <select
          value={plan}
          onChange={(e) => setPlan(e.target.value === "monthly" ? "monthly" : "annual")}
          className="px-3 py-2 text-sm border border-[var(--color-border)] rounded-lg bg-white focus:outline-none focus:border-[var(--color-forest)]"
        >
          <option value="annual">Annual — $499/yr</option>
          <option value="monthly">Monthly — $49/mo</option>
        </select>
        <button
          type="button"
          onClick={activate}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[var(--color-forest)] text-white rounded-lg hover:bg-[var(--color-forest-dark)] transition-colors cursor-pointer disabled:opacity-60"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <BadgeCheck size={14} />}
          Activate Featured
        </button>
      </ShopPicker>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      {activated && (
        <p className="mt-2 text-xs text-[var(--color-forest)] font-medium">
          ✓ {activated} is now Featured.
        </p>
      )}
    </div>
  )
}
