import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole, NormalizedAgentEvent, Project } from "../domain/types"
import type { AgentRuntimePort, ObservabilityPort, RuntimeConfig } from "../ports"
import { executeAgentRun } from "./execute-run"

const project: Project = {
  id: "p1",
  organizationId: "org1",
  vcsConnectionId: "vcs1",
  slug: "agent-ops",
  repoFullName: "ai/agent-ops",
  defaultBranch: "main",
  maxConcurrentJobs: 1,
  maxReviewRounds: 5,
  timeoutMinutes: 60,
  enabled: true,
}

const role: AgentRole = {
  id: "r1",
  organizationId: "org1",
  projectId: null,
  slug: "coder",
  name: "Coder",
  runtimeId: "rt1",
  providerId: null,
  modelId: "claude-sonnet-4",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Implement",
  permissions: [],
  triggers: ["agent:coder"],
  enabled: true,
}

const runtimeConfig: RuntimeConfig = {
  id: "rt1",
  kind: "native",
  endpointUrl: "http://litellm:4000",
}

const noopObs: ObservabilityPort = {
  kind: "noop",
  checkHealth: async () => ({ ok: true }),
  startRunTrace: async () => ({ externalUrl: "https://langfuse.ritonhub.ir/trace/run-1" }),
  recordEvent: async () => {},
  recordScore: async () => {},
  endRunTrace: async () => {},
}

test("executeAgentRun streams events and returns traceUrl on success", async () => {
  const seen: NormalizedAgentEvent[] = []
  const runtime: AgentRuntimePort = {
    kind: "native",
    checkHealth: async () => ({ ok: true }),
    listModels: async () => [],
    startSession: async () => ({ sessionId: "s-1" }),
    async *streamEvents() {
      yield { type: "status", status: "running", at: "2026-01-01T00:00:00Z" }
      yield {
        type: "message",
        role: "assistant",
        text: "Implemented cleanly.",
        model: { providerId: "native", modelId: "claude-sonnet-4" },
        at: "2026-01-01T00:00:01Z",
      }
      yield { type: "status", status: "idle", at: "2026-01-01T00:00:02Z" }
    },
    sendMessage: async () => {},
    interrupt: async () => {},
  }

  const res = await executeAgentRun({
    runId: "1",
    project,
    role,
    runtime,
    runtimeConfig,
    observability: noopObs,
    model: { providerId: "native", modelId: "claude-sonnet-4" },
    workspacePath: "/work/agent-ops",
    title: "Issue #1",
    prompt: "Do task",
    workItemRef: "1",
    timeoutMs: 60_000,
    onEvent: async (ev) => {
      seen.push(ev)
    },
  })

  assert.equal(res.status, "succeeded")
  assert.equal(res.finalMessage, "Implemented cleanly.")
  assert.equal(res.traceUrl, "https://langfuse.ritonhub.ir/trace/run-1")
  assert.equal(seen.length, 4)
  assert.equal(seen[0]?.type, "message")
})

test("executeAgentRun interrupts and fails on silent model fallback", async () => {
  let interrupted = false
  const runtime: AgentRuntimePort = {
    kind: "native",
    checkHealth: async () => ({ ok: true }),
    listModels: async () => [],
    startSession: async () => ({ sessionId: "s-2" }),
    async *streamEvents() {
      yield {
        type: "message",
        role: "assistant",
        text: "Wrong model",
        model: { providerId: "free", modelId: "cheap-model" },
        at: "2026-01-01T00:00:01Z",
      }
    },
    sendMessage: async () => {},
    interrupt: async () => {
      interrupted = true
    },
  }

  const res = await executeAgentRun({
    runId: "2",
    project,
    role,
    runtime,
    runtimeConfig,
    observability: noopObs,
    model: { providerId: "native", modelId: "claude-sonnet-4" },
    workspacePath: "/work/agent-ops",
    title: "Issue #2",
    prompt: "Do task",
    timeoutMs: 60_000,
  })

  assert.equal(res.status, "failed")
  assert.equal(interrupted, true)
  assert.match(res.error ?? "", /Silent model fallback/)
})
