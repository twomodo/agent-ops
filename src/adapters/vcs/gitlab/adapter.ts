import { timingSafeEqual } from "node:crypto"
import type { ChangeRequest, Project, WorkItem } from "@/core/domain/types"
import type { TargetRef, VcsTrackerPort, WebhookSignal } from "@/core/ports"

const RELEVANT_EVENTS = new Set([
  "Issue Hook",
  "Note Hook",
  "Merge Request Hook",
  "Pipeline Hook",
])

interface GitLabIssueResponse {
  iid: number
  title: string
  description: string | null
  state: "opened" | "closed"
  created_at: string
  labels: string[]
}

interface GitLabMrResponse {
  iid: number
  title: string
  description: string | null
  draft?: boolean
  work_in_progress?: boolean
  has_conflicts?: boolean
  labels: string[]
  source_branch: string
  sha?: string
  diff_refs?: { head_sha?: string }
  head_pipeline?: { status?: string } | null
}

type FetchFn = typeof fetch

export class GitLabAdapter implements VcsTrackerPort {
  readonly kind = "gitlab" as const

  constructor(
    private readonly token: string,
    private readonly apiBaseUrl = "https://gitlab.com/api/v4",
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  verifyWebhook(headers: Record<string, string>, _rawBody: Uint8Array, secret: string): boolean {
    const provided = headers["x-gitlab-token"] ?? headers["X-Gitlab-Token"]
    if (!provided || !secret) return false
    const a = Buffer.from(provided, "utf8")
    const b = Buffer.from(secret, "utf8")
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  }

  parseWebhook(headers: Record<string, string>, payload: unknown): WebhookSignal | null {
    const event = headers["x-gitlab-event"] ?? headers["X-Gitlab-Event"]
    if (!event || !RELEVANT_EVENTS.has(event)) return null
    if (!payload || typeof payload !== "object") return null

    const body = payload as {
      project?: { path_with_namespace?: string }
      object_attributes?: { action?: string; iid?: number; status?: string }
      issue?: { iid?: number }
      merge_request?: { iid?: number }
    }
    const repoFullName = body.project?.path_with_namespace
    if (!repoFullName) return null

    const targetIid =
      body.issue?.iid ?? body.merge_request?.iid ?? body.object_attributes?.iid

    return {
      repoFullName,
      event,
      action: body.object_attributes?.action ?? body.object_attributes?.status,
      targetRef: targetIid !== undefined ? String(targetIid) : undefined,
    }
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const maxAttempts = method === "GET" ? 3 : 1
    let lastError: unknown

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await this.fetchFn(`${this.apiBaseUrl.replace(/\/+$/, "")}${path}`, {
          method,
          headers: {
            "private-token": this.token,
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        if (!res.ok) {
          throw new Error(`GitLab ${method} ${path}: ${res.status} ${await res.text()}`)
        }
        const text = await res.text()
        return (text ? JSON.parse(text) : undefined) as T
      } catch (error) {
        lastError = error
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 250 * attempt))
        }
      }
    }
    throw lastError
  }

  private projectPath(project: Project): string {
    return encodeURIComponent(project.repoFullName)
  }

  async listOpenWorkItems(
    project: Project,
    labels?: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<WorkItem>> {
    const query = new URLSearchParams({ state: "opened", per_page: "100" })
    if (labels && labels.length > 0) {
      query.set("labels", labels.join(","))
    }
    const items = await this.request<GitLabIssueResponse[]>(
      "GET",
      `/projects/${this.projectPath(project)}/issues?${query.toString()}`,
    )
    return items.map((item) => ({
      ref: String(item.iid),
      title: item.title,
      body: item.description ?? "",
      labels: item.labels ?? [],
      state: item.state === "opened" ? "open" : "closed",
      createdAt: item.created_at,
    }))
  }

  async listOpenChangeRequests(project: Project): Promise<ReadonlyArray<ChangeRequest>> {
    const mrs = await this.request<GitLabMrResponse[]>(
      "GET",
      `/projects/${this.projectPath(project)}/merge_requests?state=opened&per_page=100`,
    )
    return mrs.map((mr) => ({
      ref: String(mr.iid),
      title: mr.title,
      body: mr.description ?? "",
      labels: mr.labels ?? [],
      headBranch: mr.source_branch,
      headSha: mr.diff_refs?.head_sha ?? mr.sha ?? "",
      isDraft: Boolean(mr.draft || mr.work_in_progress),
      checksGreen: mr.head_pipeline?.status === "success",
      mergeable: !mr.has_conflicts,
    }))
  }

  async getWorkItem(project: Project, ref: string): Promise<WorkItem> {
    const item = await this.request<GitLabIssueResponse>(
      "GET",
      `/projects/${this.projectPath(project)}/issues/${ref}`,
    )
    return {
      ref: String(item.iid),
      title: item.title,
      body: item.description ?? "",
      labels: item.labels ?? [],
      state: item.state === "opened" ? "open" : "closed",
      createdAt: item.created_at,
    }
  }

  async setLabels(
    project: Project,
    target: TargetRef,
    add: ReadonlyArray<string>,
    remove: ReadonlyArray<string>,
  ): Promise<void> {
    const resource = target.type === "pull_request" ? "merge_requests" : "issues"
    await this.request(
      "PUT",
      `/projects/${this.projectPath(project)}/${resource}/${target.ref}`,
      {
        ...(add.length > 0 ? { add_labels: add.join(",") } : {}),
        ...(remove.length > 0 ? { remove_labels: remove.join(",") } : {}),
      },
    )
  }

  async postComment(project: Project, target: TargetRef, body: string): Promise<void> {
    const resource = target.type === "pull_request" ? "merge_requests" : "issues"
    await this.request(
      "POST",
      `/projects/${this.projectPath(project)}/${resource}/${target.ref}/notes`,
      { body },
    )
  }

  async createChangeRequest(
    project: Project,
    input: { readonly title: string; readonly body: string; readonly headBranch: string; readonly baseBranch: string },
  ): Promise<ChangeRequest> {
    const mr = await this.request<GitLabMrResponse>(
      "POST",
      `/projects/${this.projectPath(project)}/merge_requests`,
      {
        title: input.title,
        description: input.body,
        source_branch: input.headBranch,
        target_branch: input.baseBranch,
      },
    )
    return {
      ref: String(mr.iid),
      title: mr.title,
      body: mr.description ?? "",
      labels: mr.labels ?? [],
      headBranch: mr.source_branch,
      headSha: mr.diff_refs?.head_sha ?? mr.sha ?? "",
      isDraft: Boolean(mr.draft || mr.work_in_progress),
      checksGreen: mr.head_pipeline?.status === "success",
      mergeable: !mr.has_conflicts,
    }
  }

  async ensureWebhook(
    project: Project,
    input: { readonly url: string; readonly secret: string },
  ): Promise<{ readonly id: string; readonly created: boolean; readonly url: string }> {
    const hooks = await this.request<Array<{ id: number; url: string }>>(
      "GET",
      `/projects/${this.projectPath(project)}/hooks`,
    )
    const payload = {
      url: input.url,
      token: input.secret,
      issues_events: true,
      merge_requests_events: true,
      note_events: true,
      pipeline_events: true,
      push_events: false,
      enable_ssl_verification: input.url.startsWith("https://"),
    }
    const existing = hooks.find((h) => h.url === input.url)
    if (existing) {
      const updated = await this.request<{ id: number; url: string }>(
        "PUT",
        `/projects/${this.projectPath(project)}/hooks/${existing.id}`,
        payload,
      )
      return { id: String(updated.id), created: false, url: updated.url }
    }
    const created = await this.request<{ id: number; url: string }>(
      "POST",
      `/projects/${this.projectPath(project)}/hooks`,
      payload,
    )
    return { id: String(created.id), created: true, url: created.url }
  }
}
