import assert from "node:assert/strict"
import test from "node:test"
import {
  extractDependencyRefs,
  isProtectedBranch,
  isSameModel,
  resolveFallbackDecision,
  selectRunnableJobs,
  sortJobsByPriority,
} from "./dispatch-policy"

test("extractDependencyRefs reads only - #n entries under Depends on", () => {
  const body = [
    "## Goal",
    "Implement feature",
    "## Depends on",
    "- #12",
    "* #34 (needs schema)",
    "Some explanatory text mentioning #99 that is not a bullet",
    "## Out of Scope",
    "- #56",
  ].join("\n")

  assert.deepEqual(extractDependencyRefs(body), [12, 34])
})

test("extractDependencyRefs returns empty array when section is missing", () => {
  assert.deepEqual(extractDependencyRefs("Just a plain issue description."), [])
  assert.deepEqual(extractDependencyRefs(null), [])
})

test("sortJobsByPriority orders fix before review before implement", () => {
  const jobs = [
    { id: "1", kind: "implement" as const },
    { id: "2", kind: "review" as const },
    { id: "3", kind: "fix" as const },
  ]
  assert.deepEqual(
    sortJobsByPriority(jobs).map((j) => j.id),
    ["3", "2", "1"],
  )
})

test("selectRunnableJobs respects remaining concurrency capacity", () => {
  const jobs = [
    { id: "impl", kind: "implement" as const },
    { id: "fix", kind: "fix" as const },
    { id: "rev", kind: "review" as const },
  ]
  assert.deepEqual(
    selectRunnableJobs(jobs, 1, 2).map((j) => j.id),
    ["fix"],
  )
  assert.deepEqual(selectRunnableJobs(jobs, 2, 2), [])
})

test("isSameModel detects silent model fallback", () => {
  assert.equal(
    isSameModel(
      { providerId: "claude-agent", modelId: "opus" },
      { providerId: "claude-agent", modelId: "opus" },
    ),
    true,
  )
  assert.equal(
    isSameModel(
      { providerId: "claude-agent", modelId: "opus" },
      { providerId: "opencode", modelId: "free-default" },
    ),
    false,
  )
})

test("resolveFallbackDecision honors fail_fast and explicit fallback policies", () => {
  assert.deepEqual(resolveFallbackDecision({ mode: "fail_fast" }, "rate_limited"), {
    action: "fail",
  })
  assert.deepEqual(
    resolveFallbackDecision(
      { mode: "fallback", target: { providerId: "litellm", modelId: "claude-sonnet" } },
      "rate_limited",
    ),
    {
      action: "fallback",
      target: { providerId: "litellm", modelId: "claude-sonnet" },
      reason: "rate_limited",
    },
  )
})

test("isProtectedBranch blocks main, master, and custom default branch", () => {
  assert.equal(isProtectedBranch("main"), true)
  assert.equal(isProtectedBranch("master"), true)
  assert.equal(isProtectedBranch("trunk", "trunk"), true)
  assert.equal(isProtectedBranch("feat/issue-42"), false)
})
