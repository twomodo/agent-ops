"use client"

import { Bot, Plus, Power, ShieldCheck, Trash2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface RoleRow {
  readonly id: string
  readonly slug: string
  readonly name: string
  readonly modelId: string
  readonly fallbackModelId: string | null
  readonly systemPrompt: string
  readonly triggers: string[]
  readonly enabled: boolean
  readonly runtimeName: string
  readonly runtimeKind: string
  readonly providerName: string | null
}

interface OptionItem {
  readonly id: string
  readonly name: string
  readonly kind: string
}

export function RolesStudio(): React.ReactElement {
  const t = useTranslations("roles")
  const tc = useTranslations("common")
  const [roles, setRoles] = useState<RoleRow[]>([])
  const [runtimes, setRuntimes] = useState<OptionItem[]>([])
  const [providers, setProviders] = useState<OptionItem[]>([])

  const [slug, setSlug] = useState("")
  const [name, setName] = useState("")
  const [runtimeId, setRuntimeId] = useState("")
  const [providerId, setProviderId] = useState("")
  const [modelId, setModelId] = useState("claude-agent/opus")
  const [fallbackModelId, setFallbackModelId] = useState("")
  const [triggers, setTriggers] = useState("status:ready, agent:coder")
  const [systemPrompt, setSystemPrompt] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadAll = useCallback(async () => {
    const [rolesRes, rtRes, provRes] = await Promise.all([
      fetch("/api/v1/roles", { cache: "no-store" }),
      fetch("/api/v1/runtimes", { cache: "no-store" }),
      fetch("/api/v1/providers", { cache: "no-store" }),
    ])
    if (rolesRes.ok) {
      const json = (await rolesRes.json()) as { roles: RoleRow[] }
      setRoles(json.roles)
    }
    if (rtRes.ok) {
      const json = (await rtRes.json()) as { runtimes: OptionItem[] }
      setRuntimes(json.runtimes)
      if (!runtimeId && json.runtimes[0]) {
        setRuntimeId(json.runtimes[0].id)
      }
    }
    if (provRes.ok) {
      const json = (await provRes.json()) as { providers: OptionItem[] }
      setProviders(json.providers)
    }
  }, [runtimeId])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch("/api/v1/roles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug,
          name,
          runtimeId,
          providerId: providerId || null,
          modelId,
          fallbackModelId: fallbackModelId || null,
          systemPrompt,
          triggers: triggers
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error ?? "Failed to create role")
        return
      }
      setSlug("")
      setName("")
      setSystemPrompt("")
      setFallbackModelId("")
      await loadAll()
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleRole(role: RoleRow) {
    await fetch(`/api/v1/roles/${role.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: !role.enabled }),
    })
    await loadAll()
  }

  async function deleteRole(id: string) {
    await fetch(`/api/v1/roles/${id}`, { method: "DELETE" })
    await loadAll()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="text-start">
        <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-primary" />
              {t("formTitle")}
            </CardTitle>
            <CardDescription>{t("formDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            {runtimes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t("noRuntimeHint")}
              </p>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleSlug">{t("slugLabel")}</Label>
                    <Input
                      id="roleSlug"
                      required
                      placeholder={t("slugPlaceholder")}
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleName">{t("nameLabel")}</Label>
                    <Input
                      id="roleName"
                      required
                      placeholder={t("namePlaceholder")}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleRuntime">{t("runtimeLabel")}</Label>
                    <select
                      id="roleRuntime"
                      required
                      value={runtimeId}
                      onChange={(e) => setRuntimeId(e.target.value)}
                      className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
                    >
                      {runtimes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.kind})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleProvider">{t("providerLabel")}</Label>
                    <select
                      id="roleProvider"
                      value={providerId}
                      onChange={(e) => setProviderId(e.target.value)}
                      className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="">{t("providerNone")}</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.kind})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleModel">{t("modelLabel")}</Label>
                    <Input
                      id="roleModel"
                      required
                      placeholder={t("modelPlaceholder")}
                      value={modelId}
                      onChange={(e) => setModelId(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleFallback">{t("fallbackModelLabel")}</Label>
                    <Input
                      id="roleFallback"
                      placeholder={t("fallbackPlaceholder")}
                      value={fallbackModelId}
                      onChange={(e) => setFallbackModelId(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="roleTriggers">{t("triggersLabel")}</Label>
                  <Input
                    id="roleTriggers"
                    placeholder={t("triggersPlaceholder")}
                    value={triggers}
                    onChange={(e) => setTriggers(e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="rolePrompt">{t("promptLabel")}</Label>
                  <textarea
                    id="rolePrompt"
                    required
                    rows={4}
                    placeholder={t("promptPlaceholder")}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    className="rounded-lg border border-input bg-background p-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                <Button type="submit" disabled={submitting}>
                  {submitting ? t("submitting") : t("submit")}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-primary" />
              {t("listTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {roles.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t("listEmpty")}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {roles.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-lg border border-border bg-background/60 p-4 text-start"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{r.name}</span>
                        <Badge variant="secondary" className="font-mono">
                          @{r.slug}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="default" className="font-mono">
                          {r.runtimeKind}
                        </Badge>
                        <Badge variant="secondary" className="font-mono">
                          {r.modelId}
                        </Badge>
                        <Badge variant={r.fallbackModelId ? "warning" : "success"}>
                          <ShieldCheck className="h-3 w-3" />
                          {r.fallbackModelId
                            ? `${t("fallbackPrefix")}: ${r.fallbackModelId}`
                            : t("failFastBadge")}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                      {r.systemPrompt}
                    </p>
                    {r.triggers.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {r.triggers.map((tr) => (
                          <Badge key={tr} variant="secondary" className="font-mono text-[10px]">
                            {tr}
                          </Badge>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => void toggleRole(r)}>
                        <Power className="h-3 w-3" />
                        {r.enabled ? tc("disable") : tc("enable")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteRole(r.id)}
                      >
                        <Trash2 className="h-3 w-3" />
                        {tc("delete")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
