"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { ShopPicker, type ShopSuggestion } from "@/components/admin/ShopPicker"

/**
 * The CRM's form controls. They receive record ids and fixed labels only:
 * never a golfer's name, email or phone, since props of client components are
 * sent to the browser as data. Nothing saves until the button is clicked.
 */

type Action = (formData: FormData) => Promise<{ error?: string } | void>

const BUTTON =
  "inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[var(--color-forest)] text-white rounded-lg hover:bg-[var(--color-forest-dark)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"

function useCrmAction(action: Action) {
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(false)
  const router = useRouter()

  function run(formData: FormData, onSaved: () => void) {
    setError("")
    setSaved(false)
    startTransition(async () => {
      const result = await action(formData)
      if (result?.error) {
        setError(result.error)
        return
      }
      setSaved(true)
      onSaved()
      router.refresh()
    })
  }
  return { run, isPending, error, saved }
}

function Feedback({ error, saved, disabledReason }: { error: string; saved: boolean; disabledReason?: string }) {
  return (
    <div aria-live="polite" className="mt-1.5 text-xs">
      {disabledReason ? <p className="text-[var(--color-charcoal-light)]">{disabledReason}</p>
        : error ? <p className="text-red-600">{error}</p>
          : saved ? <p className="text-[var(--color-forest)] font-medium">Saved ✓</p> : null}
    </div>
  )
}

/** Fields (children) plus one save button. */
export function CrmForm({
  action, fields, submitLabel, disabledReason, confirmText, children,
}: {
  action: Action
  fields: Record<string, string>
  submitLabel: string
  disabledReason?: string
  /** Asks first, for choices this screen can't reverse. */
  confirmText?: string
  children?: React.ReactNode
}) {
  const { run, isPending, error, saved } = useCrmAction(action)

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (confirmText && !window.confirm(confirmText)) return
    const form = e.currentTarget
    const formData = new FormData(form)
    for (const [k, v] of Object.entries(fields)) formData.set(k, v)
    run(formData, () => form.reset())
  }

  return (
    <form onSubmit={onSubmit}>
      <fieldset disabled={Boolean(disabledReason) || isPending} className="flex flex-wrap items-end gap-2">
        {children}
        <button type="submit" title={disabledReason} className={BUTTON}>
          {isPending && <Loader2 size={14} className="animate-spin" />}
          {submitLabel}
        </button>
      </fieldset>
      <Feedback error={error} saved={saved} disabledReason={disabledReason} />
    </form>
  )
}

/** Pick a listing, then save. The action receives its `slug`. */
export function ShopPickForm({
  action, fields, submitLabel, disabledReason,
}: {
  action: Action
  fields: Record<string, string>
  submitLabel: string
  disabledReason?: string
}) {
  const { run, isPending, error, saved } = useCrmAction(action)
  const [selected, setSelected] = useState<ShopSuggestion | null>(null)
  const [pickerKey, setPickerKey] = useState(0) // bumping it clears the search box

  function save() {
    if (!selected) return
    const formData = new FormData()
    for (const [k, v] of Object.entries(fields)) formData.set(k, v)
    formData.set("slug", selected.slug)
    run(formData, () => {
      setSelected(null)
      setPickerKey((k) => k + 1)
    })
  }

  return (
    <div>
      <ShopPicker key={pickerKey} selected={selected} onSelect={setSelected}>
        <button
          type="button"
          onClick={save}
          disabled={Boolean(disabledReason) || isPending}
          title={disabledReason}
          className={BUTTON}
        >
          {isPending && <Loader2 size={14} className="animate-spin" />}
          {submitLabel}
        </button>
      </ShopPicker>
      <Feedback error={error} saved={saved} disabledReason={disabledReason} />
    </div>
  )
}
