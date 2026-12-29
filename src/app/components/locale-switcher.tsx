"use client"

import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useTransition } from "react"
import { Select } from "@/components/ui/select"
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
    <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
      <span>{t("label")}</span>
      <Select
        ariaLabel={t("label")}
        compact
        value={currentLocale}
        disabled={isPending}
        onChange={(val) => handleChange(val as Locale)}
        options={locales.map((loc) => ({ value: loc, label: t(loc) }))}
      />
    </div>
  )
}
