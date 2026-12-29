"use client"

import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderGit2,
  Radio,
  RefreshCw,
} from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

interface JobItem {
  readonly id: string
  readonly projectId: string
  readonly projectSlug: string
  readonly repoFullName: string
  readonly kind: string
  readonly status: string
  readonly attempts: number
  readonly createdAt: string
}

interface DashboardData {
  readonly databaseOk: boolean
  readonly counts: {
    readonly projects: number
    readonly activeJobs: number
    readonly completedJobs: number
    readonly failedJobs: number
  }
  readonly recentJobs: ReadonlyArray<JobItem>
}

interface LiveEvent {
  readonly id: string
  readonly type: string
  readonly projectSlug?: string
  readonly repoFullName?: string
  readonly jobId?: string
  readonly at: string
}

interface RunSummary {
  readonly id: string
  readonly kind: string
  readonly workItemRef: string | null
  readonly status: string
  readonly traceUrl: string | null
  readonly repoFullName: string
  readonly roleSlug: string
  readonly runtimeKind: string
  readonly createdAt: string
}

function statusVariant(status: string): "success" | "warning" | "destructive" | "secondary" {
  if (status === "completed" || status === "succeeded") return "success"
  if (status === "pending" || status === "locked" || status === "running" || status === "wrapping_up") {
    return "warning"
  }
  if (status === "failed" || status === "interrupted") return "destructive"
  return "secondary"
}

export function LiveDashboard(): React.ReactElement {
  const t = useTranslations("missionControl")
  const tr = useTranslations("runs")
  const [data, setData] = useState<DashboardData | null>(null)
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [sseConnected, setSseConnected] = useState(false)
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [loading, setLoading] = useState(true)

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const [dashRes, runsRes] = await Promise.all([
        fetch("/api/v1/dashboard", { cache: "no-store" }),
        fetch("/api/v1/runs", { cache: "no-store" }),
      ])
      if (dashRes.ok) {
        setData((await dashRes.json()) as DashboardData)
      }
      if (runsRes.ok) {
        setRuns(((await runsRes.json()) as { runs: RunSummary[] }).runs)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDashboard()
    const source = new EventSource("/api/events")

    source.addEventListener("connected", () => {
      setSseConnected(true)
    })

    source.addEventListener("activity", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as Omit<LiveEvent, "id">
        setEvents((prev) => [
          { ...parsed, id: `${parsed.at}-${Math.random().toString(36).slice(2, 7)}` },
          ...prev.slice(0, 19),
        ])
        void loadDashboard()
      } catch {
        // Ignore malformed SSE event payload.
      }
    })

    source.onerror = () => {
      setSseConnected(false)
    }

    return () => {
      source.close()
    }
  }, [loadDashboard])

  const counts = data?.counts ?? { projects: 0, activeJobs: 0, completedJobs: 0, failedJobs: 0 }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-start">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
            <Badge variant={sseConnected ? "success" : "warning"}>
              <Radio className="h-3 w-3" />
              {sseConnected ? t("sseConnected") : t("sseConnecting")}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadDashboard()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("refresh")}
          </Button>
          <Button asChild size="sm">
            <Link href="/projects">
              <FolderGit2 className="h-3.5 w-3.5" />
              {t("goToProjects")}
            </Link>
          </Button>
        </div>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardDescription>{t("kpi.projects")}</CardDescription>
            <FolderGit2 className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{counts.projects}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardDescription>{t("kpi.activeJobs")}</CardDescription>
            <Clock className="h-4 w-4 text-warning" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{counts.activeJobs}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardDescription>{t("kpi.completedJobs")}</CardDescription>
            <CheckCircle2 className="h-4 w-4 text-success" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{counts.completedJobs}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardDescription>{t("kpi.failedJobs")}</CardDescription>
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{counts.failedJobs}</div>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              {t("liveFeedTitle")}
            </CardTitle>
            <CardDescription>{t("liveFeedDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs leading-relaxed text-muted-foreground">
                {t("liveFeedEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {events.map((ev) => (
                  <li
                    key={ev.id}
                    className="rounded-lg border border-border bg-background/60 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="default" className="font-mono text-[10px]">
                        {ev.type}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {new Date(ev.at).toLocaleTimeString()}
                      </span>
                    </div>
                    {(ev.repoFullName || ev.projectSlug || ev.jobId) && (
                      <div className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                        {ev.repoFullName ?? ev.projectSlug ?? ""}
                        {ev.jobId ? ` • ${ev.jobId.slice(0, 8)}` : ""}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>{t("queueTitle")}</CardTitle>
            <CardDescription>{t("queueDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            {!data || data.recentJobs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t("queueEmpty")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="pb-2 text-start font-medium">{t("columns.project")}</th>
                      <th className="pb-2 text-start font-medium">{t("columns.kind")}</th>
                      <th className="pb-2 text-start font-medium">{t("columns.status")}</th>
                      <th className="pb-2 text-start font-medium">{t("columns.attempts")}</th>
                      <th className="pb-2 text-start font-medium">{t("columns.createdAt")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {data.recentJobs.map((job) => (
                      <tr key={job.id}>
                        <td className="py-2.5 pe-3 font-mono">{job.repoFullName}</td>
                        <td className="py-2.5 pe-3 font-mono text-muted-foreground">{job.kind}</td>
                        <td className="py-2.5 pe-3">
                          <Badge variant={statusVariant(job.status)}>{job.status}</Badge>
                        </td>
                        <td className="py-2.5 pe-3 font-mono">{job.attempts}</td>
                        <td className="py-2.5 font-mono text-muted-foreground">
                          {new Date(job.createdAt).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            {tr("sectionTitle")}
          </CardTitle>
          <CardDescription>{tr("sectionDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              {tr("sectionEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {runs.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium">
                      {r.repoFullName}
                      {r.workItemRef ? ` #${r.workItemRef}` : ""}
                    </span>
                    <Badge variant={statusVariant(r.status)}>{r.status}</Badge>
                    <Badge variant="secondary" className="font-mono">
                      @{r.roleSlug}
                    </Badge>
                    <Badge variant="default" className="font-mono">
                      {r.runtimeKind}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.traceUrl && (
                      <Button asChild size="sm" variant="ghost">
                        <a href={r.traceUrl} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3 w-3" />
                          {tr("openInLangfuse")}
                        </a>
                      </Button>
                    )}
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/runs/${r.id}`}>{tr("inspectLive")}</Link>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
