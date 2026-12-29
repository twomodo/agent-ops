import type { AgentRole, ChangeRequest, JobKind, Project, WorkItem } from "../domain/types"
import { extractDependencyRefs, selectRunnableJobs } from "../policies/dispatch-policy"
import type { VcsTrackerPort } from "../ports"

export interface PlannedRun {
  readonly kind: JobKind
  readonly project: Project
  readonly role: AgentRole
  readonly targetType: "issue" | "pull_request"
  readonly targetRef: string
  readonly headBranch?: string
  readonly title: string
  readonly prompt: string
}

export interface BlockedWorkItem {
  readonly targetType: "issue" | "pull_request"
  readonly targetRef: string
  readonly title: string
  readonly reason: string
  readonly blockedBy: ReadonlyArray<number>
}

export interface DispatchPreview {
  readonly planned: ReadonlyArray<PlannedRun>
  readonly blocked: ReadonlyArray<BlockedWorkItem>
  readonly openIssuesCount: number
  readonly openPrsCount: number
}

export type ReviewVerdict = "approved" | "changes_requested"

export function parseReviewVerdict(text: string): ReviewVerdict | null {
  const match = text.match(/VERDICT:\s*(approved|changes_requested)/i)
  if (!match?.[1]) return null
  return match[1].toLowerCase() as ReviewVerdict
}

function matchesTriggers(labels: ReadonlyArray<string>, triggers: ReadonlyArray<string>): boolean {
  if (triggers.length === 0) return false
  return triggers.every((trigger) => labels.includes(trigger))
}

function findMatchingRole(
  roles: ReadonlyArray<AgentRole>,
  labels: ReadonlyArray<string>,
  fallbackSlug?: string,
): AgentRole | undefined {
  const byTrigger = roles.find((r) => r.enabled && matchesTriggers(labels, r.triggers))
  if (byTrigger) return byTrigger
  if (fallbackSlug) {
    return roles.find((r) => r.enabled && r.slug === fallbackSlug)
  }
  return undefined
}

export async function previewDispatchPass(input: {
  readonly project: Project
  readonly roles: ReadonlyArray<AgentRole>
  readonly vcs: VcsTrackerPort
  readonly activeRunCount: number
  readonly reviewRoundsByPr?: ReadonlyMap<string, number>
}): Promise<DispatchPreview> {
  const enabledRoles = input.roles.filter((r) => r.enabled)

  const [openIssues, openPrs] = await Promise.all([
    input.vcs.listOpenWorkItems(input.project),
    input.vcs.listOpenChangeRequests(input.project),
  ])

  if (enabledRoles.length === 0) {
    return {
      planned: [],
      blocked: openIssues.map((i) => ({
        targetType: "issue",
        targetRef: i.ref,
        title: i.title,
        reason: "no_enabled_roles",
        blockedBy: [],
      })),
      openIssuesCount: openIssues.length,
      openPrsCount: openPrs.length,
    }
  }

  const openIssueRefs = new Set(openIssues.map((i) => Number(i.ref)))
  const candidates: PlannedRun[] = []
  const blocked: BlockedWorkItem[] = []

  for (const pr of openPrs) {
    if (pr.isDraft) {
      blocked.push({
        targetType: "pull_request",
        targetRef: pr.ref,
        title: pr.title,
        reason: "draft_pr",
        blockedBy: [],
      })
      continue
    }

    const rounds = input.reviewRoundsByPr?.get(pr.ref) ?? 0
    if (rounds >= input.project.maxReviewRounds || pr.labels.includes("needs-owner")) {
      blocked.push({
        targetType: "pull_request",
        targetRef: pr.ref,
        title: pr.title,
        reason: "needs_owner",
        blockedBy: [],
      })
      continue
    }

    if (pr.labels.includes("review:changes")) {
      const coder = findMatchingRole(enabledRoles, pr.labels, "coder")
      if (coder) {
        candidates.push({
          kind: "fix",
          project: input.project,
          role: coder,
          targetType: "pull_request",
          targetRef: pr.ref,
          headBranch: pr.headBranch,
          title: `Fix MR/PR #${pr.ref}: ${pr.title}`,
          prompt: `Address requested review changes for #${pr.ref} (${pr.title}) on branch ${pr.headBranch}.\n\n${pr.body}`,
        })
      }
      continue
    }

    if (pr.labels.includes("needs-adr")) {
      blocked.push({
        targetType: "pull_request",
        targetRef: pr.ref,
        title: pr.title,
        reason: "needs_adr",
        blockedBy: [],
      })
      continue
    }

    if (!pr.checksGreen) {
      blocked.push({
        targetType: "pull_request",
        targetRef: pr.ref,
        title: pr.title,
        reason: "waiting_ci",
        blockedBy: [],
      })
      continue
    }

    const reviewer = findMatchingRole(enabledRoles, pr.labels, "reviewer")
    if (reviewer) {
      candidates.push({
        kind: "review",
        project: input.project,
        role: reviewer,
        targetType: "pull_request",
        targetRef: pr.ref,
        headBranch: pr.headBranch,
        title: `Review MR/PR #${pr.ref}: ${pr.title}`,
        prompt: `Review #${pr.ref} (${pr.title}) against AGENTS.md and end with VERDICT: approved or VERDICT: changes_requested.\n\n${pr.body}`,
      })
    }
  }

  for (const issue of openIssues) {
    if (issue.labels.includes("status:in-progress")) {
      blocked.push({
        targetType: "issue",
        targetRef: issue.ref,
        title: issue.title,
        reason: "in_progress",
        blockedBy: [],
      })
      continue
    }
    if (issue.labels.includes("status:blocked")) {
      blocked.push({
        targetType: "issue",
        targetRef: issue.ref,
        title: issue.title,
        reason: "status_blocked",
        blockedBy: [],
      })
      continue
    }

    const deps = extractDependencyRefs(issue.body)
    const openDeps = deps.filter((dep) => openIssueRefs.has(dep))
    if (openDeps.length > 0) {
      blocked.push({
        targetType: "issue",
        targetRef: issue.ref,
        title: issue.title,
        reason: "open_dependencies",
        blockedBy: openDeps,
      })
      continue
    }

    const role = findMatchingRole(enabledRoles, issue.labels)
    if (!role) {
      blocked.push({
        targetType: "issue",
        targetRef: issue.ref,
        title: issue.title,
        reason: "no_matching_role",
        blockedBy: [],
      })
      continue
    }

    candidates.push({
      kind: "implement",
      project: input.project,
      role,
      targetType: "issue",
      targetRef: issue.ref,
      title: `Implement #${issue.ref}: ${issue.title}`,
      prompt: `Implement issue #${issue.ref}: ${issue.title}\n\n${issue.body}`,
    })
  }

  const planned = selectRunnableJobs(candidates, input.activeRunCount, input.project.maxConcurrentJobs)
  return {
    planned,
    blocked,
    openIssuesCount: openIssues.length,
    openPrsCount: openPrs.length,
  }
}

export async function planDispatchPass(input: {
  readonly project: Project
  readonly roles: ReadonlyArray<AgentRole>
  readonly vcs: VcsTrackerPort
  readonly activeRunCount: number
  readonly reviewRoundsByPr?: ReadonlyMap<string, number>
}): Promise<ReadonlyArray<PlannedRun>> {
  const preview = await previewDispatchPass(input)
  return preview.planned
}

export function buildWorkItemSummary(item: WorkItem | ChangeRequest): string {
  return `#${item.ref} ${item.title}`
}
