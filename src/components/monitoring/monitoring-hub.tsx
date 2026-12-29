"use client"

import { LineChart, Lock, Plus, PlugZap, Trash2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface SinkItem {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly endpointUrl: string | null
  readonly enabled: boolean
  readonly hasCredentials: boolean
}

export function MonitoringHub(): React.ReactElement {
  const t = useTranslations("monitoring")
  const tc = useTranslations("common")
  const [sinks, setSinks] = useState<SinkItem[]>([])
  const [name, setName] = useState("")
  const [kind, setKind] = useState<"langfuse" | "otel">("langfuse")
  const [endpointUrl, setEndpointUrl] = useState("")
  const [publicKey, setPublicKey] = useState("")
  const [secretKey, setSecretKey] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const loadSinks = useCallback(async () => {
    const res = await fetch("/api/v1/monitoring", { cache: "no-store" })
    if (res.ok) {
      const json = (await res.json()) as { sinks: SinkItem[] }
      setSinks(json.sinks)
    }
  }, [])

  useEffect(() => {
    void loadSinks()
  }, [loadSinks])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setNote(null)
    try {
      const res = await fetch("/api/v1/monitoring", {
        method: "POST",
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
      setName("")
      setEndpointUrl("")
      setPublicKey("")
      setSecretKey("")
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

      {note && (
        <div className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm text-primary">
          {note}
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
                <select
                  id="sinkKind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as "langfuse" | "otel")}
                  className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
                >
                  <option value="langfuse">Langfuse (Self-Hosted / Cloud)</option>
                  <option value="otel">OpenTelemetry (OTLP)</option>
                </select>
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
                {submitting ? t("submitting") : t("submit")}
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
