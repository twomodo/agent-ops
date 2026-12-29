import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole, ChangeRequest, Project, WorkItem } from "../domain/types"
import type { VcsTrackerPort } from "../ports"
import { parseReviewVerdict, planDispatchPass, previewDispatchPass } from "./dispatch-pass"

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

const reviewerRole: AgentRole = {
  id: "r2",
  organizationId: "org1",
  projectId: null,
  slug: "reviewer",
  name: "Reviewer",
  runtimeId: "rt1",
  providerId: null,
  modelId: "claude-sonnet-4",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Review PR",
  permissions: [],
  triggers: ["agent:reviewer"],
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
  assert.equal(planned[0]?.headBranch, "feat/x")
  assert.equal(planned[1]?.kind, "implement")
  assert.equal(planned[1]?.targetRef, "10")
})

test("previewDispatchPass reports blocked dependencies and escalates PRs at maxReviewRounds", async () => {
  const issues: WorkItem[] = [
    {
      ref: "10",
      title: "Base issue",
      body: "Ready",
      labels: ["status:ready", "agent:coder"],
      state: "open",
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      ref: "11",
      title: "Blocked issue",
      body: "## Depends on\n- #10",
      labels: ["status:ready", "agent:coder"],
      state: "open",
      createdAt: "2026-01-01T00:01:00Z",
    },
  ]
  const prs: ChangeRequest[] = [
    {
      ref: "7",
      title: "Exhausted review MR",
      body: "Too many rounds",
      labels: ["review:changes"],
      headBranch: "feat/old",
      headSha: "def",
      isDraft: false,
      checksGreen: true,
      mergeable: true,
    },
    {
      ref: "8",
      title: "Green MR ready for review",
      body: "Looks good",
      labels: ["agent:coder"],
      headBranch: "feat/new",
      headSha: "ghi",
      isDraft: false,
      checksGreen: true,
      mergeable: true,
    },
  ]

  const preview = await previewDispatchPass({
    project,
    roles: [coderRole, reviewerRole],
    vcs: mockVcs(issues, prs),
    activeRunCount: 0,
    reviewRoundsByPr: new Map([["7", 5]]),
  })

  assert.equal(preview.planned.length, 2)
  assert.equal(preview.planned[0]?.kind, "review")
  assert.equal(preview.planned[0]?.targetRef, "8")
  assert.equal(preview.planned[1]?.kind, "implement")
  assert.equal(preview.planned[1]?.targetRef, "10")

  const escalated = preview.blocked.find((b) => b.targetRef === "7")
  assert.equal(escalated?.reason, "needs_owner")

  const depBlocked = preview.blocked.find((b) => b.targetRef === "11")
  assert.equal(depBlocked?.reason, "open_dependencies")
  assert.deepEqual(depBlocked?.blockedBy, [10])
})

test("parseReviewVerdict extracts approved and changes_requested verdicts", () => {
  assert.equal(parseReviewVerdict("Looks great.\n\nVERDICT: approved"), "approved")
  assert.equal(parseReviewVerdict("Please fix lint.\nVERDICT: CHANGES_REQUESTED"), "changes_requested")
  assert.equal(parseReviewVerdict("No explicit verdict here"), null)
})
