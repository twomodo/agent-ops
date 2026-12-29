import assert from "node:assert/strict"
import test from "node:test"
import type { Project } from "@/core/domain/types"
import { GitLabAdapter } from "./adapter"

const project: Project = {
  id: "p-gl-1",
  organizationId: "org1",
  vcsConnectionId: "vcs-gl-1",
  slug: "agent-ops",
  repoFullName: "ai/agent-ops",
  defaultBranch: "main",
  maxConcurrentJobs: 1,
  maxReviewRounds: 5,
  timeoutMinutes: 150,
  enabled: true,
}

test("GitLabAdapter verifies X-Gitlab-Token with constant-time comparison", () => {
  const adapter = new GitLabAdapter("glpat-tok", "https://gitlab.ritonhub.ir/api/v4")
  const body = new Uint8Array()

  assert.equal(adapter.verifyWebhook({ "x-gitlab-token": "my-secret" }, body, "my-secret"), true)
  assert.equal(adapter.verifyWebhook({ "x-gitlab-token": "wrong" }, body, "my-secret"), false)
  assert.equal(adapter.verifyWebhook({}, body, "my-secret"), false)
})

test("GitLabAdapter parses Issue and Merge Request webhooks and ignores unrelated events", () => {
  const adapter = new GitLabAdapter("glpat-tok", "https://gitlab.ritonhub.ir/api/v4")

  const issueSignal = adapter.parseWebhook(
    { "x-gitlab-event": "Issue Hook" },
    {
      project: { path_with_namespace: "ai/agent-ops" },
      object_attributes: { action: "update", iid: 14 },
    },
  )
  assert.deepEqual(issueSignal, {
    repoFullName: "ai/agent-ops",
    event: "Issue Hook",
    action: "update",
    targetRef: "14",
  })

  assert.equal(adapter.parseWebhook({ "x-gitlab-event": "Push Hook" }, {}), null)
})

test("GitLabAdapter lists open issues and maps state cleanly", async () => {
  const mockFetch = (async (input: string | URL) => {
    assert.ok(String(input).includes("/projects/ai%2Fagent-ops/issues"))
    return new Response(
      JSON.stringify([
        {
          iid: 5,
          title: "Add live SSE stream",
          description: "Goal...",
          state: "opened",
          created_at: "2026-01-01T00:00:00Z",
          labels: ["status:ready", "agent:coder"],
        },
      ]),
      { status: 200 },
    )
  }) as typeof fetch

  const adapter = new GitLabAdapter("glpat-tok", "https://gitlab.ritonhub.ir/api/v4", mockFetch)
  const items = await adapter.listOpenWorkItems(project, ["status:ready"])
  assert.equal(items.length, 1)
  assert.equal(items[0]?.ref, "5")
  assert.equal(items[0]?.state, "open")
})

test("GitLabAdapter ensureWebhook creates or updates project webhook idempotently", async () => {
  const calls: string[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const url = String(input)
    calls.push(`${method} ${new URL(url).pathname}`)
    if (method === "GET") {
      return new Response(JSON.stringify([]), { status: 200 })
    }
    return new Response(
      JSON.stringify({ id: 99, url: "https://agent-ops.ritonhub.ir/api/webhooks/gitlab" }),
      { status: 201 },
    )
  }) as typeof fetch

  const adapter = new GitLabAdapter("glpat-tok", "https://gitlab.ritonhub.ir/api/v4", mockFetch)
  const result = await adapter.ensureWebhook(project, {
    url: "https://agent-ops.ritonhub.ir/api/webhooks/gitlab",
    secret: "whsec_123",
  })
  assert.equal(result.created, true)
  assert.equal(result.id, "99")
  assert.ok(calls.includes("POST /api/v4/projects/ai%2Fagent-ops/hooks"))
})
