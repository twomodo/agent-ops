"use client"

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Coins,
  ExternalLink,
  FastForward,
  FileCode2,
  GitBranchPlus,
  GitPullRequest,
  MessageSquareText,
  OctagonX,
  RotateCcw,
  Send,
  Terminal,
  Wrench,
} from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { MarkdownContent } from "@/components/ui/markdown"

interface RunDetail {
  readonly id: string
  readonly kind: string
  readonly workItemRef: string | null
  readonly workItemUrl: string | null
  readonly prRef: string | null
  readonly prUrl: string | null
  readonly externalSessionId: string | null
  readonly traceUrl: string | null
  readonly status: string
  readonly errorMessage: string | null
  readonly repoFullName: string
  readonly roleName: string
  readonly roleSlug: string
  readonly modelId: string
  readonly runtimeKind: string
  readonly runtimeName: string
  readonly startedAt: string | null
  readonly finishedAt: string | null
}

interface RunEventRow {
  readonly id: string
  readonly seq: number
  readonly type: string
  readonly payloadJson: Record<string, unknown>
  readonly createdAt: string
}

function runBadgeVariant(status: string): "success" | "warning" | "destructive" | "secondary" {
  if (status === "succeeded") return "success"
  if (status === "running" || status === "wrapping_up" || status === "queued") return "warning"
  if (status === "failed" || status === "interrupted") return "destructive"
  return "secondary"
}

function formatModel(payload: Record<string, unknown>): string | null {
  const model = payload.model
  if (model && typeof model === "object") {
    const m = model as { providerId?: string; modelId?: string }
    if (m.modelId) return m.providerId ? `${m.providerId}/${m.modelId}` : m.modelId
  }
  return null
}

export function RunInspector({ runId }: { readonly runId: string }): React.ReactElement {
  const t = useTranslations("runs")
  const [run, setRun] = useState<RunDetail | null>(null)
  const [events, setEvents] = useState<RunEventRow[]>([])
  const [steerText, setSteerText] = useState("")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const loadRun = useCallback(async () => {
    const res = await fetch(`/api/v1/runs/${runId}`, { cache: "no-store" })
    if (res.ok) {
      const json = (await res.json()) as { run: RunDetail; events: RunEventRow[] }
      setRun(json.run)
      setEvents(json.events)
    }
  }, [runId])

  useEffect(() => {
    void loadRun()
    const source = new EventSource("/api/events")
    source.addEventListener("activity", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as { runId?: string }
        if (parsed.runId === runId) {
          void loadRun()
        }
      } catch {
        // Ignore malformed SSE payload.
      }
    })
    return () => source.close()
  }, [loadRun, runId])

  async function sendControl(
    action: "interrupt" | "wrap_up" | "steer" | "retry" | "salvage",
    message?: string,
  ) {
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`/api/v1/runs/${runId}/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, message }),
      })
      if (res.ok) {
        setNote(`${t("controlSent")}: ${action}`)
        if (action === "steer") setSteerText("")
        await loadRun()
      }
    } finally {
      setBusy(false)
    }
  }

  function renderEvent(ev: RunEventRow): React.ReactElement {
    const p = ev.payloadJson
    const timeLabel = new Date(ev.createdAt).toLocaleTimeString()

    if (ev.type === "status") {
      const statusText = typeof p.status === "string" ? p.status : "unknown"
      return (
        <div
          key={ev.id}
          className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-1.5 text-xs"
        >
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
            <span className="text-muted-foreground">{t("eventStatus")}:</span>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {statusText}
            </Badge>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
      )
    }

    if (ev.type === "usage") {
      const inputTokens = typeof p.inputTokens === "number" ? p.inputTokens : 0
      const outputTokens = typeof p.outputTokens === "number" ? p.outputTokens : 0
      const costUsd = typeof p.costUsd === "number" ? p.costUsd : null
      return (
        <div
          key={ev.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Coins className="h-3.5 w-3.5 text-primary" />
            <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
            <span className="font-medium">{t("eventUsage")}</span>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {t("inputTokens")}: {inputTokens.toLocaleString()} {t("tokensUnit")}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {t("outputTokens")}: {outputTokens.toLocaleString()} {t("tokensUnit")}
            </Badge>
            {costUsd !== null && (
              <Badge variant="default" className="font-mono text-[10px]">
                ${costUsd.toFixed(4)}
              </Badge>
            )}
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
      )
    }

    if (ev.type === "message") {
      const isAssistant = p.role === "assistant"
      const text = typeof p.text === "string" ? p.text : ""
      const model = formatModel(p)
      return (
        <div
          key={ev.id}
          className={
            isAssistant
              ? "rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm"
              : "rounded-lg border border-border bg-muted/40 p-4 text-sm"
          }
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {isAssistant ? (
                <Bot className="h-4 w-4 text-primary" />
              ) : (
                <MessageSquareText className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
              <Badge variant={isAssistant ? "default" : "secondary"} className="text-[11px]">
                {isAssistant ? t("eventAssistant") : t("eventPrompt")}
              </Badge>
              {model && (
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {model}
                </Badge>
              )}
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
          </div>
          <MarkdownContent content={text} />
        </div>
      )
    }

    if (ev.type === "tool_call" || ev.type === "tool_result") {
      const toolName = typeof p.tool === "string" ? p.tool : "tool"
      const summary = typeof p.summary === "string" ? p.summary : ""
      const ok = ev.type === "tool_result" ? Boolean(p.ok) : true
      return (
        <div
          key={ev.id}
          className="rounded-lg border border-border bg-background/70 p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5 text-primary" />
              <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
              <Badge variant={ok ? "secondary" : "destructive"} className="font-mono text-[10px]">
                {ev.type === "tool_call" ? t("eventToolCall") : t("eventToolResult")}: {toolName}
              </Badge>
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
          </div>
          {summary && <p className="mt-1.5 text-muted-foreground">{summary}</p>}
        </div>
      )
    }

    if (ev.type === "file_changed") {
      const path = typeof p.path === "string" ? p.path : ""
      const change = typeof p.change === "string" ? p.change : "modified"
      return (
        <div
          key={ev.id}
          className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-1.5 text-xs"
        >
          <div className="flex items-center gap-2">
            <FileCode2 className="h-3.5 w-3.5 text-primary" />
            <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {change}
            </Badge>
            <code className="font-mono text-[11px]">{path}</code>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
      )
    }

    if (ev.type === "error") {
      const message = typeof p.message === "string" ? p.message : JSON.stringify(p)
      return (
        <div
          key={ev.id}
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px]">#{ev.seq}</span>
              <span className="font-semibold">{t("eventError")}</span>
            </div>
            <span className="font-mono text-[10px]">{timeLabel}</span>
          </div>
          <p className="mt-1.5 font-mono text-[11px]">{message}</p>
        </div>
      )
    }

    return (
      <div
        key={ev.id}
        className="rounded-lg border border-border bg-background/60 p-3 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <Badge variant="secondary" className="font-mono text-[10px]">
            #{ev.seq} • {ev.type}
          </Badge>
          <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
          {JSON.stringify(p, null, 2)}
        </pre>
      </div>
    )
  }

  if (!run) {
    return (
      <div className="flex flex-col gap-4">
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href="/">
            <ArrowLeft className="h-3.5 w-3.5" />
            {t("backToMissionControl")}
          </Link>
        </Button>
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 text-start">
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/">
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("backToMissionControl")}
              </Link>
            </Button>
            <Badge variant={runBadgeVariant(run.status)}>{run.status}</Badge>
            <Badge variant="default" className="font-mono">
              {run.runtimeKind}
            </Badge>
            <Badge variant="secondary" className="font-mono">
              @{run.roleSlug}
            </Badge>
            {run.modelId && (
              <Badge variant="secondary" className="font-mono">
                {t("modelLabel")}: {run.modelId}
              </Badge>
            )}
          </div>
          <h1 className="text-xl font-semibold tracking-tight">
            {run.repoFullName}
            {run.workItemRef && run.workItemUrl ? (
              <>
                {" "}
                <a
                  href={run.workItemUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  #{run.workItemRef}
                </a>
              </>
            ) : run.workItemRef ? (
              ` #${run.workItemRef}`
            ) : (
              ""
            )}{" "}
            ({run.kind})
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {run.prUrl && run.prRef && (
            <Button asChild variant="default" size="sm">
              <a href={run.prUrl} target="_blank" rel="noreferrer">
                <GitPullRequest className="h-3.5 w-3.5" />
                {t("openChangeRequest")} #{run.prRef}
              </a>
            </Button>
          )}
          {run.traceUrl && (
            <Button asChild variant="outline" size="sm">
              <a href={run.traceUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" />
                {t("openInLangfuse")}
              </a>
            </Button>
          )}
          {run.workItemRef && !run.prRef && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void sendControl("salvage")}
            >
              <GitBranchPlus className="h-3.5 w-3.5" />
              {t("salvageMr")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void sendControl("wrap_up")}
          >
            <FastForward className="h-3.5 w-3.5" />
            {t("wrapUp")}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => void sendControl("interrupt")}
          >
            <OctagonX className="h-3.5 w-3.5" />
            {t("interrupt")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void sendControl("retry")}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("retry")}
          </Button>
        </div>
      </div>

      {note && (
        <div className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2 text-sm text-primary">
          {note}
        </div>
      )}

      {run.errorMessage && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 font-mono text-xs text-destructive">
          {run.errorMessage}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-primary" />
            {t("timelineTitle")}
          </CardTitle>
          <CardDescription>{t("timelineDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (steerText.trim()) void sendControl("steer", steerText.trim())
            }}
            className="flex items-center gap-2"
          >
            <Input
              placeholder={t("steerPlaceholder")}
              value={steerText}
              onChange={(e) => setSteerText(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={busy || !steerText.trim()}>
              <Send className="h-3.5 w-3.5" />
              {t("steerSend")}
            </Button>
          </form>

          {events.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              {t("timelineEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">{events.map((ev) => renderEvent(ev))}</div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
