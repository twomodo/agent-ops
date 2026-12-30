"use client"

import { Cpu, KeyRound, Lock, Plus, PlugZap, Server, Trash2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

interface ProviderItem {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly baseUrl: string | null
  readonly status: string
  readonly hasCredentials: boolean
}

interface RuntimeItem {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly endpointUrl: string | null
  readonly workspaceMode: string
  readonly hasCredentials: boolean
}

export function ProvidersRuntimesHub(): React.ReactElement {
  const t = useTranslations("providersHub")
  const tc = useTranslations("common")
  const [providers, setProviders] = useState<ProviderItem[]>([])
  const [runtimes, setRuntimes] = useState<RuntimeItem[]>([])
  const [feedback, setFeedback] = useState<{ readonly type: "ok" | "err"; readonly text: string } | null>(
    null,
  )

  const [pName, setPName] = useState("")
  const [pKind, setPKind] = useState("litellm")
  const [pUrl, setPUrl] = useState("")
  const [pSecret, setPSecret] = useState("")
  const [pSaving, setPSaving] = useState(false)

  const [rName, setRName] = useState("")
  const [rKind, setRKind] = useState("native")
  const [rUrl, setRUrl] = useState("")
  const [rMode, setRMode] = useState("remote")
  const [rSecret, setRSecret] = useState("")
  const [rSaving, setRSaving] = useState(false)

  const loadAll = useCallback(async () => {
    const [pRes, rRes] = await Promise.all([
      fetch("/api/v1/providers", { cache: "no-store" }),
      fetch("/api/v1/runtimes", { cache: "no-store" }),
    ])
    if (pRes.ok) setProviders(((await pRes.json()) as { providers: ProviderItem[] }).providers)
    if (rRes.ok) setRuntimes(((await rRes.json()) as { runtimes: RuntimeItem[] }).runtimes)
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  async function saveProvider(e: React.FormEvent) {
    e.preventDefault()
    setPSaving(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/v1/providers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: pName,
          kind: pKind,
          baseUrl: pUrl || undefined,
          apiKeyOrToken: pSecret || undefined,
        }),
      })
      if (res.ok) {
        setPName("")
        setPUrl("")
        setPSecret("")
        await loadAll()
      }
    } finally {
      setPSaving(false)
    }
  }

  async function saveRuntime(e: React.FormEvent) {
    e.preventDefault()
    setRSaving(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/v1/runtimes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: rName,
          kind: rKind,
          endpointUrl: rUrl || undefined,
          workspaceMode: rMode,
          passwordOrToken: rSecret || undefined,
        }),
      })
      if (res.ok) {
        setRName("")
        setRUrl("")
        setRSecret("")
        await loadAll()
      }
    } finally {
      setRSaving(false)
    }
  }

  async function testResource(path: string) {
    setFeedback(null)
    const res = await fetch(path, { method: "POST" })
    const json = (await res.json()) as { ok: boolean; details?: string }
    setFeedback({
      type: json.ok ? "ok" : "err",
      text: json.details ?? (json.ok ? "OK" : "Connection failed"),
    })
    await loadAll()
  }

  async function deleteResource(path: string) {
    setFeedback(null)
    const res = await fetch(path, { method: "DELETE" })
    if (!res.ok) {
      const json = (await res.json()) as { error?: string }
      setFeedback({ type: "err", text: json.error ?? "Delete failed" })
      return
    }
    await loadAll()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="text-start">
        <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            feedback.type === "ok"
              ? "border-success/40 bg-success/10 text-success"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <section className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" />
              {t("providerFormTitle")}
            </CardTitle>
            <CardDescription>{t("providerFormDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveProvider} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pName">{t("providerName")}</Label>
                <Input
                  id="pName"
                  required
                  placeholder={t("providerNamePlaceholder")}
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pKind">{t("providerKind")}</Label>
                  <Select
                    id="pKind"
                    value={pKind}
                    onChange={setPKind}
                    options={[
                      { value: "litellm", label: "LiteLLM Gateway" },
                      { value: "openrouter", label: "OpenRouter" },
                      { value: "claude_sub", label: "Claude Subscription (OAuth)" },
                      { value: "openai_sub", label: "ChatGPT / Codex Subscription" },
                      { value: "anthropic_api", label: "Anthropic API" },
                      { value: "openai_api", label: "OpenAI API" },
                      { value: "ollama", label: "Ollama (Local)" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pUrl">{t("providerBaseUrl")}</Label>
                  <Input
                    id="pUrl"
                    placeholder={t("providerBaseUrlPlaceholder")}
                    value={pUrl}
                    onChange={(e) => setPUrl(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pSecret">{t("providerSecret")}</Label>
                <Input
                  id="pSecret"
                  type="password"
                  value={pSecret}
                  onChange={(e) => setPSecret(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={pSaving}>
                <Plus className="h-4 w-4" />
                {pSaving ? t("saving") : t("providerSubmit")}
              </Button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
              <div className="text-xs font-medium text-muted-foreground">
                {t("providersListTitle")}
              </div>
              {providers.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("providersEmpty")}</p>
              ) : (
                providers.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-foreground">{p.name}</div>
                        {p.baseUrl && (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {p.baseUrl}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="default" className="font-mono">
                          {p.kind}
                        </Badge>
                        {p.hasCredentials && (
                          <Badge variant="success">
                            <Lock className="h-2.5 w-2.5" />
                            {t("encryptedBadge")}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void testResource(`/api/v1/providers/${p.id}/test`)}
                      >
                        <PlugZap className="h-3 w-3" />
                        {tc("testConnection")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteResource(`/api/v1/providers/${p.id}`)}
                      >
                        <Trash2 className="h-3 w-3" />
                        {tc("delete")}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              {t("runtimeFormTitle")}
            </CardTitle>
            <CardDescription>{t("runtimeFormDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveRuntime} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rName">{t("runtimeName")}</Label>
                <Input
                  id="rName"
                  required
                  placeholder={t("runtimeNamePlaceholder")}
                  value={rName}
                  onChange={(e) => setRName(e.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="rKind">{t("runtimeKind")}</Label>
                  <Select
                    id="rKind"
                    value={rKind}
                    onChange={(next) => {
                      setRKind(next)
                      if (next === "native") {
                        setRUrl("")
                        setRSecret("")
                      }
                    }}
                    options={[
                      { value: "native", label: "Native AgentOps (uses Role AI Provider)" },
                      { value: "opencode", label: "OpenCode" },
                      { value: "openhands", label: "OpenHands" },
                      { value: "claude-cli", label: "Claude Code CLI" },
                      { value: "codex-cli", label: "Codex CLI" },
                      { value: "acp", label: "ACP Agent" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="rMode">{t("runtimeWorkspaceMode")}</Label>
                  <Select
                    id="rMode"
                    value={rMode}
                    onChange={setRMode}
                    options={[
                      { value: "shared", label: "shared" },
                      { value: "remote", label: "remote" },
                    ]}
                  />
                </div>
              </div>
              {rKind === "native" ? (
                <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  {t("nativeRuntimeHint")}
                </p>
              ) : (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="rUrl">{t("runtimeEndpoint")}</Label>
                    <Input
                      id="rUrl"
                      placeholder={t("runtimeEndpointPlaceholder")}
                      value={rUrl}
                      onChange={(e) => setRUrl(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="rSecret">{t("runtimeSecret")}</Label>
                    <Input
                      id="rSecret"
                      type="password"
                      value={rSecret}
                      onChange={(e) => setRSecret(e.target.value)}
                    />
                  </div>
                </>
              )}
              <Button type="submit" disabled={rSaving}>
                <Cpu className="h-4 w-4" />
                {rSaving ? t("saving") : t("runtimeSubmit")}
              </Button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
              <div className="text-xs font-medium text-muted-foreground">
                {t("runtimesListTitle")}
              </div>
              {runtimes.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("runtimesEmpty")}</p>
              ) : (
                runtimes.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-foreground">{r.name}</div>
                        {r.endpointUrl && (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {r.endpointUrl}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="default" className="font-mono">
                          {r.kind}
                        </Badge>
                        <Badge variant="secondary" className="font-mono">
                          {r.workspaceMode}
                        </Badge>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void testResource(`/api/v1/runtimes/${r.id}/test`)}
                      >
                        <PlugZap className="h-3 w-3" />
                        {tc("testConnection")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteResource(`/api/v1/runtimes/${r.id}`)}
                      >
                        <Trash2 className="h-3 w-3" />
                        {tc("delete")}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
