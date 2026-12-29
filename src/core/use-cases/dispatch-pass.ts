import type { AgentRole, ChangeRequest, JobKind, Project, WorkItem } from "../domain/types"
import { extractDependencyRefs, selectRunnableJobs } from "../policies/dispatch-policy"
import type { VcsTrackerPort } from "../ports"

export interface PlannedRun {
  readonly kind: JobKind
  readonly project: Project
  readonly role: AgentRole
  readonly targetType: "issue" | "pull_request"
  readonly targetRef: string
  readonly title: string
  readonly prompt: string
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

export async function planDispatchPass(input: {
  readonly project: Project
  readonly roles: ReadonlyArray<AgentRole>
  readonly vcs: VcsTrackerPort
  readonly activeRunCount: number
}): Promise<ReadonlyArray<PlannedRun>> {
  const enabledRoles = input.roles.filter((r) => r.enabled)
  if (enabledRoles.length === 0) return []

  const [openIssues, openPrs] = await Promise.all([
    input.vcs.listOpenWorkItems(input.project),
    input.vcs.listOpenChangeRequests(input.project),
  ])

  const openIssueRefs = new Set(openIssues.map((i) => Number(i.ref)))
  const candidates: PlannedRun[] = []

  for (const pr of openPrs) {
    if (pr.isDraft) continue
    if (pr.labels.includes("review:changes")) {
      const coder = findMatchingRole(enabledRoles, pr.labels, "coder")
      if (coder) {
        candidates.push({
          kind: "fix",
          project: input.project,
          role: coder,
          targetType: "pull_request",
          targetRef: pr.ref,
          title: `Fix MR/PR #${pr.ref}: ${pr.title}`,
          prompt: `Address requested review changes for #${pr.ref} (${pr.title}).\n\n${pr.body}`,
        })
      }
      continue
    }

    if (pr.checksGreen && !pr.labels.includes("needs-adr") && !pr.labels.includes("needs-owner")) {
      const reviewer = findMatchingRole(enabledRoles, pr.labels, "reviewer")
      if (reviewer) {
        candidates.push({
          kind: "review",
          project: input.project,
          role: reviewer,
          targetType: "pull_request",
          targetRef: pr.ref,
          title: `Review MR/PR #${pr.ref}: ${pr.title}`,
          prompt: `Review #${pr.ref} (${pr.title}) against AGENTS.md and end with VERDICT: approved or VERDICT: changes_requested.\n\n${pr.body}`,
        })
      }
    }
  }

  for (const issue of openIssues) {
    if (issue.labels.includes("status:in-progress") || issue.labels.includes("status:blocked")) {
      continue
    }
    const deps = extractDependencyRefs(issue.body)
    const hasOpenDependency = deps.some((dep) => openIssueRefs.has(dep))
    if (hasOpenDependency) continue

    const role = findMatchingRole(enabledRoles, issue.labels)
    if (!role) continue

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

  return selectRunnableJobs(candidates, input.activeRunCount, input.project.maxConcurrentJobs)
}

export function buildWorkItemSummary(item: WorkItem | ChangeRequest): string {
  return `#${item.ref} ${item.title}`
}
