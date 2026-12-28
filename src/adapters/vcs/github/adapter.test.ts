import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import test from "node:test"
import type { Project } from "@/core/domain/types"
import { GitHubAdapter } from "./adapter"

const project: Project = {
  id: "p1",
  organizationId: "org1",
  vcsConnectionId: "vcs1",
  slug: "agent-ops",
  repoFullName: "twomodo/agent-ops",
  defaultBranch: "main",
  maxConcurrentJobs: 1,
  maxReviewRounds: 5,
  timeoutMinutes: 150,
  enabled: true,
}

test("GitHubAdapter verifies valid HMAC-SHA256 webhook signatures only", () => {
  const adapter = new GitHubAdapter("tok")
  const body = Buffer.from('{"action":"labeled"}', "utf8")
  const secret = "webhook-secret"
  const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

  assert.equal(adapter.verifyWebhook({ "x-hub-signature-256": sig }, body, secret), true)
  assert.equal(adapter.verifyWebhook({ "x-hub-signature-256": "sha256=bad" }, body, secret), false)
  assert.equal(adapter.verifyWebhook({}, body, secret), false)
})

test("GitHubAdapter parses relevant webhook events and ignores unrelated ones", () => {
  const adapter = new GitHubAdapter("tok")
  const signal = adapter.parseWebhook(
    { "x-github-event": "issues" },
    { action: "labeled", repository: { full_name: "twomodo/agent-ops" }, issue: { number: 7 } },
  )
  assert.deepEqual(signal, {
    repoFullName: "twomodo/agent-ops",
    event: "issues",
    action: "labeled",
    targetRef: "7",
  })

  assert.equal(adapter.parseWebhook({ "x-github-event": "star" }, {}), null)
})

test("GitHubAdapter filters out pull requests from listOpenWorkItems and retries GET failures", async () => {
  let attempts = 0
  const mockFetch = (async () => {
    attempts++
    if (attempts === 1) throw new Error("ECONNRESET")
    return new Response(
      JSON.stringify([
        {
          number: 1,
          title: "Real issue",
          body: "Details",
          state: "open",
          created_at: "2026-01-01T00:00:00Z",
          labels: [{ name: "status:ready" }],
        },
        {
          number: 2,
          title: "A pull request",
          body: "",
          state: "open",
          created_at: "2026-01-01T00:00:00Z",
          labels: [],
          pull_request: {},
        },
      ]),
      { status: 200 },
    )
  }) as typeof fetch

  const adapter = new GitHubAdapter("tok", "https://api.github.test", mockFetch)
  const items = await adapter.listOpenWorkItems(project, ["status:ready"])
  assert.equal(attempts, 2)
  assert.equal(items.length, 1)
  assert.equal(items[0]?.ref, "1")
})
