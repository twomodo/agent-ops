import type { FallbackPolicy, JobKind, ModelRef } from "../domain/types"

const JOB_PRIORITY: Record<JobKind, number> = {
  fix: 0,
  review: 1,
  implement: 2,
  plan: 3,
  custom: 4,
}

export interface CandidateJob {
  readonly id: string
  readonly kind: JobKind
  readonly projectId: string
  readonly agentRoleId: string
  readonly workItemRef: string
}

/**
 * Extracts issue dependency numbers listed as `- #123` under a `Depends on` heading.
 */
export function extractDependencyRefs(body: string | null | undefined): number[] {
  if (!body) return []
  const lines = body.split(/\r?\n/)
  const refs: number[] = []
  let inSection = false

  for (const line of lines) {
    if (/^\s*(?:#{1,6}\s+|\*\*)?Depends on\b/i.test(line)) {
      inSection = true
      continue
    }
    if (inSection && /^\s*#{1,6}\s+/.test(line)) {
      break
    }
    if (inSection) {
      const match = /^\s*[-*]\s+#(\d+)\b/.exec(line)
      if (match?.[1]) {
        refs.push(Number(match[1]))
      }
    }
  }
  return refs
}

/**
 * Sorts jobs so fixes and reviews are never starved behind new implementation tasks.
 */
export function sortJobsByPriority<T extends { readonly kind: JobKind }>(
  jobs: ReadonlyArray<T>,
): T[] {
  return [...jobs].sort((a, b) => JOB_PRIORITY[a.kind] - JOB_PRIORITY[b.kind])
}

/**
 * Selects up to the remaining concurrency slots in priority order.
 */
export function selectRunnableJobs<T extends { readonly kind: JobKind }>(
  candidates: ReadonlyArray<T>,
  activeCount: number,
  maxConcurrent: number,
): T[] {
  const available = Math.max(maxConcurrent - activeCount, 0)
  if (available === 0) return []
  return sortJobsByPriority(candidates).slice(0, available)
}

/**
 * Verifies that an agent runtime did not silently fall back to a different model.
 */
export function isSameModel(expected: ModelRef, actual: ModelRef): boolean {
  return expected.providerId === actual.providerId && expected.modelId === actual.modelId
}

/**
 * Resolves whether a run should fail fast or explicitly switch to a configured fallback model.
 */
export function resolveFallbackDecision(
  policy: FallbackPolicy,
  reason: "unavailable" | "rate_limited",
): { readonly action: "fail" } | { readonly action: "fallback"; readonly target: ModelRef; readonly reason: string } {
  if (policy.mode === "fail_fast") {
    return { action: "fail" }
  }
  return {
    action: "fallback",
    target: policy.target,
    reason,
  }
}

/**
 * Guardrail preventing any autonomous agent or workspace adapter from pushing to protected branches.
 */
export function isProtectedBranch(branch: string, defaultBranch = "main"): boolean {
  const normalized = branch.trim().toLowerCase()
  return normalized === "main" || normalized === "master" || normalized === defaultBranch.trim().toLowerCase()
}
