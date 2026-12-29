"use client"

import { Eye, FolderGit2, GitBranch, Lock, Pencil, Play, Plus, PlugZap, Power, Trash2, Webhook, X } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

interface ProjectRow {
  readonly id: string
  readonly slug: string
  readonly repoFullName: string
  readonly defaultBranch: string
  readonly maxConcurrentJobs: number
  readonly vcsKind: string
  readonly apiBaseUrl: string | null
  readonly hasAccessToken: boolean
  readonly enabled: boolean
}

interface QueuePreviewData {
  readonly openIssuesCount: number
  readonly openPrsCount: number
  readonly planned: ReadonlyArray<{
    readonly kind: string
    readonly targetType: string
    readonly targetRef: string
    readonly title: string
    readonly roleSlug: string
    readonly roleName: string
  }>
  readonly blocked: ReadonlyArray<{
    readonly targetType: string
    readonly targetRef: string
    readonly title: string
    readonly reason: string
    readonly blockedBy: ReadonlyArray<number>
  }>
}

export function ProjectsManager(): React.ReactElement {
  const t = useTranslations("projects")
  const tc = useTranslations("common")
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [slug, setSlug] = useState("")
  const [repoFullName, setRepoFullName] = useState("")
  const [vcsKind, setVcsKind] = useState<"gitlab" | "github_pat">("gitlab")
  const [apiBaseUrl, setApiBaseUrl] = useState("https://gitlab.ritonhub.ir/api/v4")
  const [accessToken, setAccessToken] = useState("")
  const [defaultBranch, setDefaultBranch] = useState("main")
  const [maxConcurrentJobs, setMaxConcurrentJobs] = useState("1")
  const [webhookSecret, setWebhookSecret] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, QueuePreviewData>>({})
  const [feedback, setFeedback] = useState<{ readonly type: "ok" | "err"; readonly text: string } | null>(
    null,
  )

  const loadProjects = useCallback(async () => {
    const res = await fetch("/api/v1/projects", { cache: "no-store" })
    if (res.ok) {
      const json = (await res.json()) as { projects: ProjectRow[] }
      setProjects(json.projects)
    }
  }, [])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  function resetForm() {
    setEditingId(null)
    setSlug("")
    setRepoFullName("")
    setVcsKind("gitlab")
    setApiBaseUrl("https://gitlab.ritonhub.ir/api/v4")
    setAccessToken("")
    setDefaultBranch("main")
    setMaxConcurrentJobs("1")
    setWebhookSecret("")
  }

  function startEdit(p: ProjectRow) {
    setEditingId(p.id)
    setSlug(p.slug)
    setRepoFullName(p.repoFullName)
    setVcsKind(p.vcsKind === "gitlab" ? "gitlab" : "github_pat")
    setApiBaseUrl(
      p.apiBaseUrl ??
        (p.vcsKind === "gitlab" ? "https://gitlab.ritonhub.ir/api/v4" : "https://api.github.com"),
    )
    setDefaultBranch(p.defaultBranch)
    setMaxConcurrentJobs(String(p.maxConcurrentJobs))
    setAccessToken("")
    setWebhookSecret("")
    setFeedback(null)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setFeedback(null)
    try {
      const res = await fetch(editingId ? `/api/v1/projects/${editingId}` : "/api/v1/projects", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          editingId
            ? {
                defaultBranch,
                maxConcurrentJobs: Number(maxConcurrentJobs),
                apiBaseUrl: apiBaseUrl || undefined,
                accessToken: accessToken || undefined,
                webhookSecret: webhookSecret || undefined,
              }
            : {
                slug,
                repoFullName,
                vcsKind,
                apiBaseUrl: apiBaseUrl || undefined,
                accessToken: accessToken || undefined,
                defaultBranch,
                maxConcurrentJobs: Number(maxConcurrentJobs),
                webhookSecret: webhookSecret || undefined,
              },
        ),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setFeedback({ type: "err", text: json.error ?? "Failed to save project" })
        return
      }
      resetForm()
      await loadProjects()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleTrigger(projectId: string) {
    setBusyId(projectId)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/projects/${projectId}/trigger`, { method: "POST" })
      const json = (await res.json()) as { jobId?: string; error?: string }
      if (!res.ok || !json.jobId) {
        setFeedback({ type: "err", text: json.error ?? "Failed to trigger pass" })
        return
      }
      setFeedback({ type: "ok", text: t("triggeredSuccess", { jobId: json.jobId.slice(0, 8) }) })
    } finally {
      setBusyId(null)
    }
  }

  async function handleDryRun(projectId: string) {
    setBusyId(projectId)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/projects/${projectId}/queue-preview`, { cache: "no-store" })
      const json = (await res.json()) as QueuePreviewData & { error?: string }
      if (!res.ok) {
        setFeedback({ type: "err", text: json.error ?? "Failed to preview queue" })
        return
      }
      setPreviews((prev) => ({ ...prev, [projectId]: json }))
    } finally {
      setBusyId(null)
    }
  }

  async function handleTest(projectId: string) {
    setBusyId(projectId)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/projects/${projectId}/test`, { method: "POST" })
      const json = (await res.json()) as { ok: boolean; details?: string }
      setFeedback({
        type: json.ok ? "ok" : "err",
        text: json.details ?? (json.ok ? "OK" : "Connection failed"),
      })
    } finally {
      setBusyId(null)
    }
  }

  async function handleRegisterWebhook(projectId: string) {
    setBusyId(projectId)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/projects/${projectId}/webhook`, { method: "POST" })
      const json = (await res.json()) as { ok: boolean; details?: string }
      setFeedback({
        type: json.ok ? "ok" : "err",
        text: json.details ?? (json.ok ? "Webhook registered" : "Failed to register webhook"),
      })
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  async function handleToggle(project: ProjectRow) {
    setBusyId(project.id)
    try {
      await fetch(`/api/v1/projects/${project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !project.enabled }),
      })
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(projectId: string) {
    setBusyId(projectId)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/projects/${projectId}`, { method: "DELETE" })
      if (!res.ok) {
        const json = (await res.json()) as { error?: string }
        setFeedback({ type: "err", text: json.error ?? "Failed to delete project" })
        return
      }
      await loadProjects()
    } finally {
      setBusyId(null)
    }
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
                {editingId ? `${tc("edit")}: ${slug}` : t("formTitle")}
              </span>
              {editingId && (
                <Button type="button" size="sm" variant="ghost" onClick={resetForm}>
                  <X className="h-3.5 w-3.5" />
                  {tc("cancel")}
                </Button>
              )}
            </CardTitle>
            <CardDescription>{t("formDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="slug">{t("slugLabel")}</Label>
                  <Input
                    id="slug"
                    required
                    disabled={Boolean(editingId)}
                    placeholder={t("slugPlaceholder")}
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="vcs">{t("vcsLabel")}</Label>
                  <Select
                    id="vcs"
                    disabled={Boolean(editingId)}
                    value={vcsKind}
                    onChange={(val) => {
                      const next = val as "gitlab" | "github_pat"
                      setVcsKind(next)
                      setApiBaseUrl(
                        next === "gitlab"
                          ? "https://gitlab.ritonhub.ir/api/v4"
                          : "https://api.github.com",
                      )
                    }}
                    options={[
                      { value: "gitlab", label: t("vcsGitlab") },
                      { value: "github_pat", label: t("vcsGithub") },
                    ]}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="repo">{t("repoLabel")}</Label>
                <Input
                  id="repo"
                  required
                  disabled={Boolean(editingId)}
                  placeholder={t("repoPlaceholder")}
                  value={repoFullName}
                  onChange={(e) => setRepoFullName(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="apiBaseUrl">{tc("apiBaseUrlLabel")}</Label>
                <Input
                  id="apiBaseUrl"
                  type="url"
                  placeholder={tc("apiBaseUrlPlaceholder")}
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="accessToken">{tc("accessTokenLabel")}</Label>
                <Input
                  id="accessToken"
                  type="password"
                  placeholder={tc("accessTokenPlaceholder")}
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="branch">{t("branchLabel")}</Label>
                  <Input
                    id="branch"
                    required
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="concurrency">{t("concurrencyLabel")}</Label>
                  <Input
                    id="concurrency"
                    type="number"
                    min={1}
                    max={10}
                    value={maxConcurrentJobs}
                    onChange={(e) => setMaxConcurrentJobs(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="secret">{t("secretLabel")}</Label>
                <Input
                  id="secret"
                  type="password"
                  placeholder={t("secretPlaceholder")}
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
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
              <FolderGit2 className="h-4 w-4 text-primary" />
              {t("listTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {projects.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                {t("listEmpty")}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col gap-3 rounded-lg border border-border bg-background/60 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="text-start">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-medium">{p.repoFullName}</span>
                          <Badge variant="default">
                            {p.vcsKind === "gitlab" ? t("vcsGitlab") : t("vcsGithub")}
                          </Badge>
                          <Badge variant={p.enabled ? "success" : "secondary"}>
                            {p.enabled ? tc("enabled") : tc("disabled")}
                          </Badge>
                          {p.hasAccessToken && (
                            <Badge variant="secondary">
                              <Lock className="h-2.5 w-2.5" />
                              {tc("tokenStoredBadge")}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <GitBranch className="h-3 w-3" />
                            {t("branchMeta")}: {p.defaultBranch}
                          </span>
                          <span className="font-mono">
                            {t("concurrencyMeta")}: {p.maxConcurrentJobs}
                          </span>
                          {p.apiBaseUrl && <span className="font-mono">{p.apiBaseUrl}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyId === p.id}
                        onClick={() => void handleTrigger(p.id)}
                      >
                        <Play className="h-3.5 w-3.5" />
                        {t("triggerPass")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => void handleDryRun(p.id)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {t("dryRunPreview")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => void handleTest(p.id)}
                      >
                        <PlugZap className="h-3.5 w-3.5" />
                        {tc("testConnection")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => void handleRegisterWebhook(p.id)}
                      >
                        <Webhook className="h-3.5 w-3.5" />
                        {tc("registerWebhook")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => startEdit(p)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {tc("edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => void handleToggle(p)}
                      >
                        <Power className="h-3.5 w-3.5" />
                        {p.enabled ? tc("disable") : tc("enable")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === p.id}
                        onClick={() => void handleDelete(p.id)}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {tc("delete")}
                      </Button>
                    </div>

                    {(() => {
                      const preview = previews[p.id]
                      if (!preview) return null
                      return (
                        <div className="mt-1 flex flex-col gap-2.5 rounded-lg border border-border/80 bg-muted/30 p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{t("previewTitle")}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {t("previewCounts", {
                                issues: preview.openIssuesCount,
                                prs: preview.openPrsCount,
                              })}
                            </span>
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-medium text-success">
                              {t("previewRunnable")} ({preview.planned.length})
                            </span>
                            {preview.planned.length === 0 ? (
                              <p className="text-[11px] text-muted-foreground">{t("previewNoneRunnable")}</p>
                            ) : (
                              preview.planned.map((item) => (
                                <div
                                  key={`${item.kind}-${item.targetRef}`}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-success/30 bg-success/5 px-2.5 py-1.5"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant="success" className="font-mono text-[10px]">
                                      {item.kind}
                                    </Badge>
                                    <span className="font-mono text-[11px]">#{item.targetRef}</span>
                                    <span className="text-foreground">{item.title}</span>
                                  </div>
                                  <Badge variant="secondary" className="font-mono text-[10px]">
                                    @{item.roleSlug}
                                  </Badge>
                                </div>
                              ))
                            )}
                          </div>

                          {preview.blocked.length > 0 && (
                            <div className="flex flex-col gap-1.5">
                              <span className="text-[11px] font-medium text-muted-foreground">
                                {t("previewBlocked")} ({preview.blocked.length})
                              </span>
                              {preview.blocked.slice(0, 8).map((item) => (
                                <div
                                  key={`${item.targetType}-${item.targetRef}`}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-background/60 px-2.5 py-1.5"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      #{item.targetRef}
                                    </span>
                                    <span className="text-muted-foreground">{item.title}</span>
                                  </div>
                                  <Badge variant="secondary" className="font-mono text-[10px]">
                                    {item.blockedBy.length > 0
                                      ? `Depends on ${item.blockedBy.map((d) => `#${d}`).join(", ")}`
                                      : item.reason}
                                  </Badge>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })()}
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
