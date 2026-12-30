"use client"

import { Bot, Pencil, Plus, Power, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ModelCombobox } from "@/components/ui/model-combobox"
import { Select } from "@/components/ui/select"

interface RoleRow {
  readonly id: string
  readonly slug: string
  readonly name: string
  readonly runtimeId: string
  readonly providerId: string | null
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

interface DiscoveredModel {
  readonly id: string
  readonly providerId: string
  readonly modelId: string
  readonly available: boolean
}

export function RolesStudio(): React.ReactElement {
  const t = useTranslations("roles")
  const tc = useTranslations("common")
  const [roles, setRoles] = useState<RoleRow[]>([])
  const [runtimes, setRuntimes] = useState<OptionItem[]>([])
  const [providers, setProviders] = useState<OptionItem[]>([])

  const [editingId, setEditingId] = useState<string | null>(null)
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

  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModel[]>([])
  const [loadingModels, setLoadingModels] = useState(false)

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

  const loadModels = useCallback(async () => {
    const endpoint = providerId
      ? `/api/v1/providers/${providerId}/models`
      : runtimeId
        ? `/api/v1/runtimes/${runtimeId}/models`
        : null
    if (!endpoint) {
      setDiscoveredModels([])
      return
    }
    setLoadingModels(true)
    try {
      const res = await fetch(endpoint, { cache: "no-store" })
      if (res.ok) {
        const json = (await res.json()) as { models?: DiscoveredModel[] }
        setDiscoveredModels(json.models ?? [])
      }
    } finally {
      setLoadingModels(false)
    }
  }, [providerId, runtimeId])

  useEffect(() => {
    void loadModels()
  }, [loadModels])

  function resetForm() {
    setEditingId(null)
    setSlug("")
    setName("")
    setProviderId("")
    setModelId("claude-agent/opus")
    setFallbackModelId("")
    setTriggers("status:ready, agent:coder")
    setSystemPrompt("")
    setError(null)
  }

  function startEdit(role: RoleRow) {
    setEditingId(role.id)
    setSlug(role.slug)
    setName(role.name)
    setRuntimeId(role.runtimeId)
    setProviderId(role.providerId ?? "")
    setModelId(role.modelId)
    setFallbackModelId(role.fallbackModelId ?? "")
    setTriggers(role.triggers.join(", "))
    setSystemPrompt(role.systemPrompt)
    setError(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      const payload = {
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
      }
      const res = await fetch(editingId ? `/api/v1/roles/${editingId}` : "/api/v1/roles", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error ?? "Failed to save role")
        return
      }
      resetForm()
      await loadAll()
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleRole(role: RoleRow) {
    setError(null)
    const res = await fetch(`/api/v1/roles/${role.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: !role.enabled }),
    })
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      setError(json.error ?? "Failed to update role")
      return
    }
    await loadAll()
  }

  async function deleteRole(id: string) {
    setError(null)
    const res = await fetch(`/api/v1/roles/${id}`, { method: "DELETE" })
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      setError(json.error ?? "Failed to delete role")
      return
    }
    if (editingId === id) resetForm()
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
            <CardTitle className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                {editingId ? (
                  <Pencil className="h-4 w-4 text-primary" />
                ) : (
                  <Plus className="h-4 w-4 text-primary" />
                )}
                {editingId ? `${tc("edit")}: @${slug}` : t("formTitle")}
              </span>
              {editingId && (
                <Button type="button" size="sm" variant="ghost" onClick={resetForm}>
                  <X className="h-3.5 w-3.5" />
                  {tc("cancel")}
                </Button>
              )}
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
                      disabled={Boolean(editingId)}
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
                    <Select
                      id="roleRuntime"
                      value={runtimeId}
                      onChange={setRuntimeId}
                      options={runtimes.map((r) => ({
                        value: r.id,
                        label: `${r.name} (${r.kind})`,
                      }))}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="roleProvider">{t("providerLabel")}</Label>
                    <Select
                      id="roleProvider"
                      value={providerId}
                      onChange={setProviderId}
                      options={[
                        { value: "", label: t("providerNone") },
                        ...providers.map((p) => ({
                          value: p.id,
                          label: `${p.name} (${p.kind})`,
                        })),
                      ]}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="roleModel">{t("modelLabel")}</Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={loadingModels}
                      onClick={() => void loadModels()}
                      className="h-6 px-2 text-[11px]"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingModels ? "animate-spin" : ""}`} />
                      {discoveredModels.length > 0
                        ? t("modelsLoaded", { count: discoveredModels.length })
                        : t("loadModels")}
                    </Button>
                  </div>
                  <ModelCombobox
                    id="roleModel"
                    value={modelId}
                    onChange={setModelId}
                    options={discoveredModels}
                    placeholder={t("modelPlaceholder")}
                    searchPlaceholder={t("searchModelsPlaceholder")}
                    emptyLabel={t("noModelsFound")}
                    useCustomLabel={(q) => t("useCustomModel", { model: q })}
                    pageLabel={(page, total) => t("modelPageLabel", { page, total })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="roleFallback">{t("fallbackModelLabel")}</Label>
                  <ModelCombobox
                    id="roleFallback"
                    value={fallbackModelId}
                    onChange={setFallbackModelId}
                    options={discoveredModels}
                    placeholder={t("fallbackPlaceholder")}
                    searchPlaceholder={t("searchModelsPlaceholder")}
                    emptyLabel={t("noModelsFound")}
                    useCustomLabel={(q) => t("useCustomModel", { model: q })}
                    pageLabel={(page, total) => t("modelPageLabel", { page, total })}
                    allowClear
                    clearLabel={t("fallbackPlaceholder")}
                  />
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
                  {submitting ? t("submitting") : editingId ? tc("saveChanges") : t("submit")}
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
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => startEdit(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                        {tc("edit")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void toggleRole(r)}>
                        <Power className="h-3.5 w-3.5" />
                        {r.enabled ? tc("disable") : tc("enable")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void deleteRole(r.id)}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
