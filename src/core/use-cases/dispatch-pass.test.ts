import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole, ChangeRequest, Project, WorkItem } from "../domain/types"
import type { VcsTrackerPort } from "../ports"
import { planDispatchPass } from "./dispatch-pass"

const project: Project = {
  id: "p1",
  organizationId: "org1",
  vcsConnectionId: "vcs1",
  slug: "agent-ops",
  repoFullName: "ai/agent-ops",
  defaultBranch: "main",
  maxConcurrentJobs: 2,
  maxReviewRounds: 5,
  timeoutMinutes: 60,
  enabled: true,
}

const coderRole: AgentRole = {
  id: "r1",
  organizationId: "org1",
  projectId: null,
  slug: "coder",
  name: "Coder",
  runtimeId: "rt1",
  providerId: null,
  modelId: "claude-sonnet-4",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Implement task",
  permissions: [],
  triggers: ["status:ready", "agent:coder"],
  enabled: true,
}

function mockVcs(issues: WorkItem[], prs: ChangeRequest[]): VcsTrackerPort {
  return {
    kind: "gitlab",
    verifyWebhook: () => true,
    parseWebhook: () => null,
    listOpenWorkItems: async () => issues,
    listOpenChangeRequests: async () => prs,
    getWorkItem: async (_p, ref) => issues.find((i) => i.ref === ref)!,
    setLabels: async () => {},
    postComment: async () => {},
    createChangeRequest: async () => prs[0]!,
  }
}

test("planDispatchPass prioritizes fixes over ready issues and skips blocked dependencies", async () => {
  const issues: WorkItem[] = [
    {
      ref: "10",
      title: "Base issue",
      body: "Ready now",
      labels: ["status:ready", "agent:coder"],
      state: "open",
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      ref: "11",
      title: "Dependent issue",
      body: "## Depends on\n- #10",
      labels: ["status:ready", "agent:coder"],
      state: "open",
      createdAt: "2026-01-01T00:01:00Z",
    },
  ]
  const prs: ChangeRequest[] = [
    {
      ref: "3",
      title: "Existing MR",
      body: "Needs fix",
      labels: ["review:changes"],
      headBranch: "feat/x",
      headSha: "abc",
      isDraft: false,
      checksGreen: true,
      mergeable: true,
    },
  ]

  const planned = await planDispatchPass({
    project,
    roles: [coderRole],
    vcs: mockVcs(issues, prs),
    activeRunCount: 0,
  })

  assert.equal(planned.length, 2)
  assert.equal(planned[0]?.kind, "fix")
  assert.equal(planned[0]?.targetRef, "3")
  assert.equal(planned[1]?.kind, "implement")
  assert.equal(planned[1]?.targetRef, "10")
})
