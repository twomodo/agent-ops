"use client"

import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useTransition } from "react"
import { locales, type Locale } from "@/i18n/config"

export function LocaleSwitcher({ currentLocale }: { readonly currentLocale: Locale }) {
  const router = useRouter()
  const t = useTranslations("locale")
  const [isPending, startTransition] = useTransition()

  function handleChange(nextLocale: Locale) {
    startTransition(async () => {
      await fetch("/api/locale", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locale: nextLocale }),
      })
      router.refresh()
    })
  }

  return (
    <label className="inline-flex items-center gap-2 text-sm text-zinc-300">
      <span>{t("label")}</span>
      <select
        aria-label={t("label")}
        value={currentLocale}
        disabled={isPending}
        onChange={(e) => handleChange(e.target.value as Locale)}
        className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
      >
        {locales.map((loc) => (
          <option key={loc} value={loc}>
            {t(loc)}
          </option>
        ))}
      </select>
    </label>
  )
}
