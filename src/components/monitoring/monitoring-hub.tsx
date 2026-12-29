"use client"

import { Activity, Clock, Coins, LineChart, Lock, Pencil, Plus, PlugZap, Trash2, TrendingUp, X } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

interface SinkItem {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly endpointUrl: string | null
  readonly enabled: boolean
  readonly hasCredentials: boolean
}

interface TelemetryMetrics {
  readonly totalRuns: number
  readonly succeededRuns: number
  readonly failedRuns: number
  readonly successRatePct: number
  readonly avgDurationSeconds: number
  readonly totalInputTokens: number
  readonly totalOutputTokens: number
  readonly reviewApproved: number
  readonly reviewChangesRequested: number
  readonly byProject: ReadonlyArray<{
    readonly repoFullName: string
    readonly total: number
    readonly succeeded: number
    readonly failed: number
  }>
}

export function MonitoringHub(): React.ReactElement {
  const t = useTranslations("monitoring")
  const tc = useTranslations("common")
  const [sinks, setSinks] = useState<SinkItem[]>([])
  const [metrics, setMetrics] = useState<TelemetryMetrics | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [kind, setKind] = useState<"langfuse" | "otel">("langfuse")
  const [endpointUrl, setEndpointUrl] = useState("")
  const [publicKey, setPublicKey] = useState("")
  const [secretKey, setSecretKey] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const loadSinks = useCallback(async () => {
    const [sRes, mRes] = await Promise.all([
      fetch("/api/v1/monitoring", { cache: "no-store" }),
      fetch("/api/v1/monitoring/metrics", { cache: "no-store" }),
    ])
    if (sRes.ok) {
      const json = (await sRes.json()) as { sinks: SinkItem[] }
      setSinks(json.sinks)
    }
    if (mRes.ok) {
      const json = (await mRes.json()) as { metrics: TelemetryMetrics }
      setMetrics(json.metrics)
    }
  }, [])

  useEffect(() => {
    void loadSinks()
  }, [loadSinks])

  function resetForm() {
    setEditingId(null)
    setName("")
    setKind("langfuse")
    setEndpointUrl("")
    setPublicKey("")
    setSecretKey("")
  }

  function startEdit(s: SinkItem) {
    setEditingId(s.id)
    setName(s.name)
    setKind(s.kind === "otel" ? "otel" : "langfuse")
    setEndpointUrl(s.endpointUrl ?? "")
    setPublicKey("")
    setSecretKey("")
    setNote(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setNote(null)
    try {
      const res = await fetch(editingId ? `/api/v1/monitoring/${editingId}` : "/api/v1/monitoring", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          kind,
          endpointUrl,
          publicKey: publicKey || undefined,
          secretKey: secretKey || undefined,
        }),
      })
      const json = (await res.json()) as { healthNote?: string; error?: string }
      if (!res.ok) {
        setNote(json.error ?? "Failed to save sink")
        return
      }
      setNote(`${t("statusLabel")}: ${json.healthNote ?? "saved"}`)
      resetForm()
      await loadSinks()
    } finally {
      setSubmitting(false)
    }
  }

  async function testSink(id: string) {
    setNote(null)
    const res = await fetch(`/api/v1/monitoring/${id}/test`, { method: "POST" })
    const json = (await res.json()) as { ok: boolean; details?: string }
    setNote(`${t("statusLabel")}: ${json.ok ? "OK" : "ERROR"} (${json.details ?? ""})`)
  }

  async function deleteSink(id: string) {
    await fetch(`/api/v1/monitoring/${id}`, { method: "DELETE" })
    await loadSinks()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="text-start">
        <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {metrics && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="flex items-center justify-between pt-5">
              <div className="text-start">
                <p className="text-xs text-muted-foreground">{t("kpiTotalRuns")}</p>
                <p className="mt-1 font-mono text-2xl font-semibold">{metrics.totalRuns}</p>
              </div>
              <Activity className="h-5 w-5 text-primary" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between pt-5">
              <div className="text-start">
                <p className="text-xs text-muted-foreground">{t("kpiSuccessRate")}</p>
                <p className="mt-1 font-mono text-2xl font-semibold">{metrics.successRatePct}%</p>
              </div>
              <TrendingUp className="h-5 w-5 text-success" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between pt-5">
              <div className="text-start">
                <p className="text-xs text-muted-foreground">{t("kpiAvgDuration")}</p>
                <p className="mt-1 font-mono text-2xl font-semibold">{metrics.avgDurationSeconds}s</p>
              </div>
              <Clock className="h-5 w-5 text-primary" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between pt-5">
              <div className="text-start">
                <p className="text-xs text-muted-foreground">{t("kpiTotalTokens")}</p>
                <p className="mt-1 font-mono text-lg font-semibold">
                  {(metrics.totalInputTokens + metrics.totalOutputTokens).toLocaleString()}
                </p>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {metrics.totalInputTokens.toLocaleString()} in /{" "}
                  {metrics.totalOutputTokens.toLocaleString()} out
                </p>
              </div>
              <Coins className="h-5 w-5 text-primary" />
            </CardContent>
          </Card>
        </div>
      )}

      {note && (
        <div className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm text-primary">
          {note}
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
                {editingId ? `${tc("edit")}: ${name}` : t("formTitle")}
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
            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sinkName">{t("nameLabel")}</Label>
                <Input
                  id="sinkName"
                  required
                  placeholder={t("namePlaceholder")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sinkKind">{t("kindLabel")}</Label>
                <Select
                  id="sinkKind"
                  disabled={Boolean(editingId)}
                  value={kind}
                  onChange={(val) => setKind(val as "langfuse" | "otel")}
                  options={[
                    { value: "langfuse", label: "Langfuse (Self-Hosted / Cloud)" },
                    { value: "otel", label: "OpenTelemetry (OTLP)" },
                  ]}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sinkUrl">{t("endpointLabel")}</Label>
                <Input
                  id="sinkUrl"
                  type="url"
                  required
                  placeholder={t("endpointPlaceholder")}
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                />
              </div>

              {kind === "langfuse" && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sinkPk">{t("publicKeyLabel")}</Label>
                  <Input
                    id="sinkPk"
                    value={publicKey}
                    onChange={(e) => setPublicKey(e.target.value)}
                  />
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sinkSk">{t("secretKeyLabel")}</Label>
                <Input
                  id="sinkSk"
                  type="password"
                  value={secretKey}
                  onChange={(e) => setSecretKey(e.target.value)}
                />
              </div>

              <Button type="submit" disabled={submitting}>
                {submitting ? t("submitting") : editingId ? tc("saveChanges") : t("submit")}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LineChart className="h-4 w-4 text-primary" />
              {t("listTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {sinks.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t("listEmpty")}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {sinks.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="text-start">
                      <div className="font-medium text-foreground">{s.name}</div>
                      {s.endpointUrl && (
                        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                          {s.endpointUrl}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="default" className="font-mono">
                        {s.kind}
                      </Badge>
                      {s.hasCredentials && (
                        <Badge variant="success">
                          <Lock className="h-2.5 w-2.5" />
                        </Badge>
                      )}
                      <Button size="sm" variant="outline" onClick={() => startEdit(s)}>
                        <Pencil className="h-3 w-3" />
                        {tc("edit")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void testSink(s.id)}>
                        <PlugZap className="h-3 w-3" />
                        {tc("testConnection")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteSink(s.id)}
                      >
                        <Trash2 className="h-3 w-3" />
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
