"use client"

import { Activity, Bot, Cpu, FolderGit2, LineChart, Terminal } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTranslations } from "next-intl"
import type * as React from "react"
import { LocaleSwitcher } from "@/app/components/locale-switcher"
import { Badge } from "@/components/ui/badge"
import type { Locale } from "@/i18n/config"
import { cn } from "@/lib/cn"

export function AppShell({
  currentLocale,
  children,
}: {
  readonly currentLocale: Locale
  readonly children: React.ReactNode
}): React.ReactElement {
  const pathname = usePathname()
  const tApp = useTranslations("app")
  const tNav = useTranslations("nav")

  const navItems = [
    { href: "/", label: tNav("missionControl"), icon: Activity, enabled: true },
    { href: "/projects", label: tNav("projects"), icon: FolderGit2, enabled: true },
    { href: "#", label: tNav("agents"), icon: Bot, enabled: false },
    { href: "#", label: tNav("providers"), icon: Cpu, enabled: false },
    { href: "#", label: tNav("monitoring"), icon: LineChart, enabled: false },
  ]

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-64 shrink-0 flex-col border-e border-border bg-card/50 p-4 md:flex">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Terminal className="h-4 w-4" />
          </div>
          <div className="text-start">
            <div className="text-sm font-semibold leading-none">{tApp("name")}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{tApp("phaseBadge")}</div>
          </div>
        </div>

        <nav className="mt-6 flex flex-1 flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = item.enabled && pathname === item.href
            if (!item.enabled) {
              return (
                <div
                  key={item.label}
                  className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-muted-foreground/60"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </span>
                  <Badge variant="secondary" className="text-[10px]">
                    {tNav("comingSoon")}
                  </Badge>
                </div>
              )
            }
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-border bg-card/30 px-6 py-3">
          <div className="flex items-center gap-3 md:hidden">
            <Link href="/" className="text-sm font-semibold">
              {tApp("name")}
            </Link>
            <Link
              href="/projects"
              className="rounded-md bg-secondary px-2.5 py-1 text-xs text-secondary-foreground"
            >
              {tNav("projects")}
            </Link>
          </div>
          <div className="hidden text-xs text-muted-foreground md:block">{tApp("tagline")}</div>
          <LocaleSwitcher currentLocale={currentLocale} />
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">{children}</main>
      </div>
    </div>
  )
}
