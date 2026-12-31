"use client"

import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Bot,
  Bug,
  Coins,
  ExternalLink,
  FastForward,
  FileCode2,
  GitBranchPlus,
  GitPullRequest,
  Loader2,
  MessageSquare,
  MessageSquareText,
  OctagonX,
  RotateCcw,
  Send,
  User,
  Wrench,
} from "lucide-react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useStickToBottom } from "use-stick-to-bottom"
import {
  CollapsibleToolItem,
  ExplorationGroupItem,
  TodoChecklistCard,
} from "@/components/mission-control/chat-activity-items"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { MarkdownContent } from "@/components/ui/markdown"
import {
  projectRunTranscript,
  type RawRunEvent,
  type TranscriptItem,
} from "@/core/domain/run-transcript"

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
  const [events, setEvents] = useState<RawRunEvent[]>([])
  const [viewMode, setViewMode] = useState<"chat" | "debug">("chat")
  const [steerText, setSteerText] = useState("")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const { scrollRef, contentRef, isAtBottom, scrollToBottom } = useStickToBottom()

  const loadRun = useCallback(async () => {
    const res = await fetch(`/api/v1/runs/${runId}`, { cache: "no-store" })
    if (res.ok) {
      const json = (await res.json()) as { run: RunDetail; events: RawRunEvent[] }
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

  const projected = useMemo(() => projectRunTranscript(events), [events])
  const isActive = run?.status === "running" || run?.status === "wrapping_up" || run?.status === "queued"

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

  function renderChatItem(item: TranscriptItem): React.ReactElement {
    const timeLabel = new Date(item.createdAt).toLocaleTimeString()

    if (item.kind === "message") {
      const isAssistant = item.role === "assistant"
      const isUser = item.role === "user"
      return (
        <motion.div
          key={item.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className={
            isAssistant
              ? "rounded-xl border border-primary/25 bg-card p-4 text-sm shadow-xs"
              : isUser
                ? "ms-auto max-w-[85%] rounded-xl border border-primary/30 bg-primary/10 p-4 text-sm"
                : "rounded-xl border border-border/80 bg-muted/35 p-4 text-sm"
          }
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {isAssistant ? (
                <Bot className="h-4 w-4 text-primary" />
              ) : isUser ? (
                <User className="h-4 w-4 text-primary" />
              ) : (
                <MessageSquareText className="h-4 w-4 text-muted-foreground" />
              )}
              <Badge variant={isAssistant || isUser ? "default" : "secondary"} className="text-[11px]">
                {isAssistant ? t("eventAssistant") : isUser ? t("eventUser") : t("eventPrompt")}
              </Badge>
              {item.model && (
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {item.model}
                </Badge>
              )}
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
          </div>
          <MarkdownContent content={item.text} />
        </motion.div>
      )
    }

    if (item.kind === "exploration_group") {
      return (
        <ExplorationGroupItem
          key={item.id}
          activities={item.activities}
          summaryLabel={t("exploredSteps", { count: item.activities.length })}
          showOutputLabel={t("showOutput")}
          hideOutputLabel={t("hideOutput")}
        />
      )
    }

    if (item.kind === "tool_activity") {
      return (
        <CollapsibleToolItem
          key={item.id}
          activity={item.activity}
          showOutputLabel={t("showOutput")}
          hideOutputLabel={t("hideOutput")}
        />
      )
    }

    if (item.kind === "todo_update") {
      return <TodoChecklistCard key={item.id} title={t("todoTitle")} todos={item.todos} />
    }

    return (
      <motion.div
        key={item.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span className="font-semibold">{t("eventError")}</span>
          </div>
          <span className="font-mono text-[10px]">{timeLabel}</span>
        </div>
        <p className="mt-1.5 font-mono text-[11px]">{item.message}</p>
      </motion.div>
    )
  }

  function renderRawDebugEvent(ev: RawRunEvent): React.ReactElement {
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
            <Badge variant="secondary" className="font-mono text-[10px]">
              {t("inputTokens")}: {inputTokens.toLocaleString()}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {t("outputTokens")}: {outputTokens.toLocaleString()}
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

    if (ev.type === "tool_call" || ev.type === "tool_result") {
      const toolName = typeof p.tool === "string" ? p.tool : "tool"
      const summary = typeof p.summary === "string" ? p.summary : ""
      const ok = ev.type === "tool_result" ? Boolean(p.ok) : true
      return (
        <div key={ev.id} className="rounded-lg border border-border bg-background/70 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5 text-primary" />
              <span className="font-mono text-[10px] text-muted-foreground">#{ev.seq}</span>
              <Badge variant={ok ? "secondary" : "destructive"} className="font-mono text-[10px]">
                {ev.type}: {toolName}
              </Badge>
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
          </div>
          {summary && (
            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
              {summary}
            </pre>
          )}
        </div>
      )
    }

    const model = formatModel(p)
    return (
      <div key={ev.id} className="rounded-lg border border-border bg-background/60 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="font-mono text-[10px]">
              #{ev.seq} · {ev.type}
            </Badge>
            {model && (
              <Badge variant="secondary" className="font-mono text-[10px]">
                {model}
              </Badge>
            )}
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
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

  const totalTokens = projected.totals.inputTokens + projected.totals.outputTokens

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-[calc(100vh-7rem)] min-h-[540px] flex-col gap-3">
        {/* Sticky Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/80 px-4 py-3 backdrop-blur-sm">
          <div className="flex min-w-0 flex-col gap-1 text-start">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button asChild variant="ghost" size="sm" className="h-7 px-2">
                <Link href="/">
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t("backToMissionControl")}
                </Link>
              </Button>
              <Badge variant={runBadgeVariant(run.status)} className="gap-1">
                {isActive && <Loader2 className="h-3 w-3 animate-spin" />}
                {run.status}
              </Badge>
              <Badge variant="default" className="font-mono text-[11px]">
                {run.runtimeKind}
              </Badge>
              <Badge variant="secondary" className="font-mono text-[11px]">
                @{run.roleSlug}
              </Badge>
              {run.modelId && (
                <Badge variant="secondary" className="hidden font-mono text-[11px] sm:inline-flex">
                  {run.modelId}
                </Badge>
              )}
            </div>
            <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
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
              <span className="font-normal text-muted-foreground">({run.kind})</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Chat vs Raw Debug Toggle */}
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("chat")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "chat"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                {t("viewChat")}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("debug")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "debug"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Bug className="h-3.5 w-3.5" />
                {t("viewDebug")}
              </button>
            </div>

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
          </div>
        </div>

        {note && (
          <div className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2 text-xs text-primary">
            {note}
          </div>
        )}

        {run.errorMessage && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 font-mono text-xs text-destructive">
            {run.errorMessage}
          </div>
        )}

        {/* Main Chat + Right Summary Sidebar */}
        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Chat Column */}
          <div className="relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card/40">
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <div ref={contentRef} className="mx-auto flex max-w-3xl flex-col gap-3">
                {events.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    {t("timelineEmpty")}
                  </p>
                ) : viewMode === "chat" ? (
                  projected.items.map((item) => renderChatItem(item))
                ) : (
                  events.map((ev) => renderRawDebugEvent(ev))
                )}

                {isActive && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-primary"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t("agentWorking")}</span>
                  </motion.div>
                )}
              </div>
            </div>

            {/* Floating Jump-to-Latest Button */}
            <AnimatePresence>
              {!isAtBottom && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  className="pointer-events-none absolute inset-x-0 bottom-20 flex justify-center"
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void scrollToBottom()}
                    className="pointer-events-auto rounded-full border border-border shadow-md"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                    {t("jumpToLatest")}
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Sticky Bottom Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (steerText.trim()) void sendControl("steer", steerText.trim())
              }}
              className="border-t border-border bg-card/90 p-3 backdrop-blur-sm"
            >
              <div className="mx-auto flex max-w-3xl items-center gap-2">
                <Input
                  placeholder={t("steerPlaceholder")}
                  value={steerText}
                  onChange={(e) => setSteerText(e.target.value)}
                  className="bg-background"
                />
                <Button type="submit" size="sm" disabled={busy || !steerText.trim()}>
                  <Send className="h-3.5 w-3.5" />
                  {t("steerSend")}
                </Button>
              </div>
            </form>
          </div>

          {/* Right Summary Sidebar */}
          <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Coins className="h-4 w-4 text-primary" />
                  {t("usageSummaryTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-border/60 bg-background/60 p-2.5">
                  <div className="text-[11px] text-muted-foreground">{t("tokensUnit")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold">
                    {totalTokens.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-border/60 bg-background/60 p-2.5">
                  <div className="text-[11px] text-muted-foreground">{t("toolCallsLabel")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold">
                    {projected.totals.toolCalls}
                  </div>
                </div>
                <div className="col-span-2 flex items-center justify-between rounded-lg border border-border/60 bg-background/60 px-2.5 py-2">
                  <span className="text-[11px] text-muted-foreground">{t("costLabel")}</span>
                  <span className="font-mono text-xs font-semibold">
                    ${projected.totals.costUsd.toFixed(4)}
                  </span>
                </div>
                <div className="col-span-2 flex flex-wrap gap-1.5 pt-1">
                  {isActive ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void sendControl("wrap_up")}
                        className="flex-1"
                      >
                        <FastForward className="h-3.5 w-3.5" />
                        {t("wrapUp")}
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busy}
                        onClick={() => void sendControl("interrupt")}
                        className="flex-1"
                      >
                        <OctagonX className="h-3.5 w-3.5" />
                        {t("interrupt")}
                      </Button>
                    </>
                  ) : (
                    <>
                      {run.workItemRef && !run.prRef && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void sendControl("salvage")}
                          className="flex-1"
                        >
                          <GitBranchPlus className="h-3.5 w-3.5" />
                          {t("salvageMr")}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void sendControl("retry")}
                        className="flex-1"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {t("retry")}
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                {projected.todos.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("todoEmpty")}</p>
                ) : (
                  <TodoChecklistCard title={t("todoTitle")} todos={projected.todos} compact />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <FileCode2 className="h-4 w-4 text-primary" />
                  {t("changedFilesTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {projected.changedFiles.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("changedFilesEmpty")}</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {projected.changedFiles.map((file) => (
                      <li
                        key={file}
                        className="truncate rounded-md border border-border/60 bg-background/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground"
                        title={file}
                      >
                        {file}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </MotionConfig>
  )
}
