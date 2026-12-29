import { createHmac, timingSafeEqual } from "node:crypto"
import type { ChangeRequest, Project, WorkItem } from "@/core/domain/types"
import type { TargetRef, VcsTrackerPort, WebhookSignal } from "@/core/ports"

const RELEVANT_EVENTS = new Set([
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
  "check_suite",
  "check_run",
])

interface GitHubIssueResponse {
  number: number
  title: string
  body: string | null
  state: "open" | "closed"
  created_at: string
  labels: Array<{ name?: string }>
  pull_request?: unknown
}

interface GitHubPrResponse {
  number: number
  title: string
  body: string | null
  draft: boolean
  mergeable: boolean | null
  labels: Array<{ name?: string }>
  head: { ref: string; sha: string }
}

type FetchFn = typeof fetch

export class GitHubAdapter implements VcsTrackerPort {
  readonly kind = "github_pat" as const

  constructor(
    private readonly token: string,
    private readonly apiBaseUrl = "https://api.github.com",
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  verifyWebhook(headers: Record<string, string>, rawBody: Uint8Array, secret: string): boolean {
    const signature = headers["x-hub-signature-256"] ?? headers["X-Hub-Signature-256"]
    if (!signature || !secret) return false
    const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`
    const sigBuf = Buffer.from(signature, "utf8")
    const expBuf = Buffer.from(expected, "utf8")
    if (sigBuf.length !== expBuf.length) return false
    return timingSafeEqual(sigBuf, expBuf)
  }

  parseWebhook(headers: Record<string, string>, payload: unknown): WebhookSignal | null {
    const event = headers["x-github-event"] ?? headers["X-GitHub-Event"]
    if (!event || !RELEVANT_EVENTS.has(event)) return null
    if (!payload || typeof payload !== "object") return null

    const body = payload as {
      action?: string
      repository?: { full_name?: string }
      issue?: { number?: number }
      pull_request?: { number?: number }
      check_suite?: { pull_requests?: Array<{ number?: number }> }
    }
    const repoFullName = body.repository?.full_name
    if (!repoFullName) return null

    const targetNumber =
      body.issue?.number ??
      body.pull_request?.number ??
      body.check_suite?.pull_requests?.[0]?.number

    return {
      repoFullName,
      event,
      action: body.action,
      targetRef: targetNumber !== undefined ? String(targetNumber) : undefined,
    }
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const maxAttempts = method === "GET" ? 3 : 1
    let lastError: unknown

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await this.fetchFn(`${this.apiBaseUrl}${path}`, {
          method,
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${this.token}`,
            "x-github-api-version": "2022-11-28",
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        if (!res.ok) {
          throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`)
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

  async listOpenWorkItems(
    project: Project,
    labels?: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<WorkItem>> {
    const query = new URLSearchParams({ state: "open", per_page: "100" })
    if (labels && labels.length > 0) {
      query.set("labels", labels.join(","))
    }
    const items = await this.request<GitHubIssueResponse[]>(
      "GET",
      `/repos/${project.repoFullName}/issues?${query.toString()}`,
    )
    return items
      .filter((item) => !item.pull_request)
      .map((item) => ({
        ref: String(item.number),
        title: item.title,
        body: item.body ?? "",
        labels: item.labels.map((l) => l.name ?? "").filter(Boolean),
        state: item.state,
        createdAt: item.created_at,
      }))
  }

  async listOpenChangeRequests(project: Project): Promise<ReadonlyArray<ChangeRequest>> {
    const prs = await this.request<GitHubPrResponse[]>(
      "GET",
      `/repos/${project.repoFullName}/pulls?state=open&per_page=100`,
    )
    return prs.map((pr) => ({
      ref: String(pr.number),
      title: pr.title,
      body: pr.body ?? "",
      labels: pr.labels.map((l) => l.name ?? "").filter(Boolean),
      headBranch: pr.head.ref,
      headSha: pr.head.sha,
      isDraft: pr.draft,
      checksGreen: false,
      mergeable: pr.mergeable !== false,
    }))
  }

  async getWorkItem(project: Project, ref: string): Promise<WorkItem> {
    const item = await this.request<GitHubIssueResponse>(
      "GET",
      `/repos/${project.repoFullName}/issues/${ref}`,
    )
    return {
      ref: String(item.number),
      title: item.title,
      body: item.body ?? "",
      labels: item.labels.map((l) => l.name ?? "").filter(Boolean),
      state: item.state,
      createdAt: item.created_at,
    }
  }

  async setLabels(
    project: Project,
    target: TargetRef,
    add: ReadonlyArray<string>,
    remove: ReadonlyArray<string>,
  ): Promise<void> {
    if (add.length > 0) {
      await this.request("POST", `/repos/${project.repoFullName}/issues/${target.ref}/labels`, {
        labels: [...add],
      })
    }
    for (const label of remove) {
      await this.request(
        "DELETE",
        `/repos/${project.repoFullName}/issues/${target.ref}/labels/${encodeURIComponent(label)}`,
      ).catch(() => {})
    }
  }

  async postComment(project: Project, target: TargetRef, body: string): Promise<void> {
    await this.request("POST", `/repos/${project.repoFullName}/issues/${target.ref}/comments`, {
      body,
    })
  }

  async createChangeRequest(
    project: Project,
    input: { readonly title: string; readonly body: string; readonly headBranch: string; readonly baseBranch: string },
  ): Promise<ChangeRequest> {
    const pr = await this.request<GitHubPrResponse>("POST", `/repos/${project.repoFullName}/pulls`, {
      title: input.title,
      body: input.body,
      head: input.headBranch,
      base: input.baseBranch,
    })
    return {
      ref: String(pr.number),
      title: pr.title,
      body: pr.body ?? "",
      labels: pr.labels.map((l) => l.name ?? "").filter(Boolean),
      headBranch: pr.head.ref,
      headSha: pr.head.sha,
      isDraft: pr.draft,
      checksGreen: false,
      mergeable: pr.mergeable !== false,
    }
  }

  async ensureWebhook(
    project: Project,
    input: { readonly url: string; readonly secret: string },
  ): Promise<{ readonly id: string; readonly created: boolean; readonly url: string }> {
    const hooks = await this.request<Array<{ id: number; config?: { url?: string } }>>(
      "GET",
      `/repos/${project.repoFullName}/hooks`,
    )
    const body = {
      name: "web",
      active: true,
      events: [
        "issues",
        "issue_comment",
        "pull_request",
        "pull_request_review",
        "check_suite",
        "check_run",
      ],
      config: {
        url: input.url,
        content_type: "json",
        secret: input.secret,
        insecure_ssl: input.url.startsWith("https://") ? "0" : "1",
      },
    }
    const existing = hooks.find((h) => h.config?.url === input.url)
    if (existing) {
      const updated = await this.request<{ id: number }>(
        "PATCH",
        `/repos/${project.repoFullName}/hooks/${existing.id}`,
        body,
      )
      return { id: String(updated.id), created: false, url: input.url }
    }
    const created = await this.request<{ id: number }>(
      "POST",
      `/repos/${project.repoFullName}/hooks`,
      body,
    )
    return { id: String(created.id), created: true, url: input.url }
  }
}
