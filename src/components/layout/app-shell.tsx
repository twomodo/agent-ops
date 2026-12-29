"use client"

import {
  Activity,
  Bot,
  Cpu,
  FolderGit2,
  KeyRound,
  LineChart,
  LogOut,
  Settings,
  Terminal,
  UserCircle2,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { LocaleSwitcher } from "@/app/components/locale-switcher"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { Locale } from "@/i18n/config"
import { cn } from "@/lib/cn"

interface AuthMeState {
  readonly authRequired: boolean
  readonly authenticated: boolean
  readonly oidcConfigured: boolean
  readonly user: {
    readonly email: string
    readonly name: string
    readonly role: string
  } | null
}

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
  const tAuth = useTranslations("auth")
  const [auth, setAuth] = useState<AuthMeState | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<AuthMeState>) : null))
      .then((data) => {
        if (active && data) setAuth(data)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [pathname])

  if (pathname === "/login") {
    return (
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <header className="flex items-center justify-end border-b border-border bg-card/30 px-6 py-3">
          <LocaleSwitcher currentLocale={currentLocale} />
        </header>
        <main className="flex-1">{children}</main>
      </div>
    )
  }

  const navItems = [
    { href: "/", label: tNav("missionControl"), icon: Activity },
    { href: "/projects", label: tNav("projects"), icon: FolderGit2 },
    { href: "/agents", label: tNav("agents"), icon: Bot },
    { href: "/providers", label: tNav("providers"), icon: Cpu },
    { href: "/monitoring", label: tNav("monitoring"), icon: LineChart },
    { href: "/settings", label: tNav("settings"), icon: Settings },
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
            const active = pathname === item.href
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
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/30 px-6 py-3">
          <div className="flex flex-wrap items-center gap-2 md:hidden">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs",
                  pathname === item.href
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground",
                )}
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="hidden text-xs text-muted-foreground md:block">{tApp("tagline")}</div>
          <div className="flex items-center gap-3">
            {auth?.authenticated && auth.user ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 text-xs text-foreground sm:inline-flex">
                  <UserCircle2 className="h-4 w-4 text-primary" />
                  <span>{auth.user.name}</span>
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {auth.user.role}
                  </Badge>
                </span>
                <Button asChild variant="outline" size="sm">
                  <a href="/api/auth/logout">
                    <LogOut className="h-3.5 w-3.5" />
                    {tAuth("signOut")}
                  </a>
                </Button>
              </div>
            ) : auth?.oidcConfigured ? (
              <Button asChild variant="outline" size="sm">
                <a href="/api/auth/login">
                  <KeyRound className="h-3.5 w-3.5" />
                  {tAuth("signInShort")}
                </a>
              </Button>
            ) : null}
            <LocaleSwitcher currentLocale={currentLocale} />
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">{children}</main>
      </div>
    </div>
  )
}
