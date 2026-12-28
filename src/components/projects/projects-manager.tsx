"use client"

import { FolderGit2, GitBranch, Play, Plus } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface ProjectRow {
  readonly id: string
  readonly slug: string
  readonly repoFullName: string
  readonly defaultBranch: string
  readonly maxConcurrentJobs: number
  readonly vcsKind: string
  readonly enabled: boolean
}

export function ProjectsManager(): React.ReactElement {
  const t = useTranslations("projects")
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [slug, setSlug] = useState("")
  const [repoFullName, setRepoFullName] = useState("")
  const [vcsKind, setVcsKind] = useState<"gitlab" | "github_pat">("gitlab")
  const [defaultBranch, setDefaultBranch] = useState("main")
  const [maxConcurrentJobs, setMaxConcurrentJobs] = useState("1")
  const [webhookSecret, setWebhookSecret] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [triggeringId, setTriggeringId] = useState<string | null>(null)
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

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/v1/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug,
          repoFullName,
          vcsKind,
          defaultBranch,
          maxConcurrentJobs: Number(maxConcurrentJobs),
          webhookSecret: webhookSecret || undefined,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setFeedback({ type: "err", text: json.error ?? "Failed to create project" })
        return
      }
      setSlug("")
      setRepoFullName("")
      setWebhookSecret("")
      await loadProjects()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleTrigger(projectId: string) {
    setTriggeringId(projectId)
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
      setTriggeringId(null)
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
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-primary" />
              {t("formTitle")}
            </CardTitle>
            <CardDescription>{t("formDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="slug">{t("slugLabel")}</Label>
                <Input
                  id="slug"
                  required
                  placeholder={t("slugPlaceholder")}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="repo">{t("repoLabel")}</Label>
                <Input
                  id="repo"
                  required
                  placeholder={t("repoPlaceholder")}
                  value={repoFullName}
                  onChange={(e) => setRepoFullName(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="vcs">{t("vcsLabel")}</Label>
                  <select
                    id="vcs"
                    value={vcsKind}
                    onChange={(e) => setVcsKind(e.target.value as "gitlab" | "github_pat")}
                    className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="gitlab">{t("vcsGitlab")}</option>
                    <option value="github_pat">{t("vcsGithub")}</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="branch">{t("branchLabel")}</Label>
                  <Input
                    id="branch"
                    required
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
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
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-4"
                  >
                    <div className="text-start">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-medium">{p.repoFullName}</span>
                        <Badge variant="default">
                          {p.vcsKind === "gitlab" ? t("vcsGitlab") : t("vcsGithub")}
                        </Badge>
                      </div>
                      <div className="mt-1.5 flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <GitBranch className="h-3 w-3" />
                          {t("branchMeta")}: {p.defaultBranch}
                        </span>
                        <span className="font-mono">
                          {t("concurrencyMeta")}: {p.maxConcurrentJobs}
                        </span>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={triggeringId === p.id}
                      onClick={() => void handleTrigger(p.id)}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {triggeringId === p.id ? t("triggering") : t("triggerPass")}
                    </Button>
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
