import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole } from "@/core/domain/types"
import type { RuntimeConfig } from "@/core/ports"
import { NativeAgentAdapter } from "./adapter"

const config: RuntimeConfig = {
  id: "rt-native-1",
  kind: "native",
  endpointUrl: "http://litellm.local:4000",
  credentials: { apiKey: "sk-litellm-test" },
}

const role: AgentRole = {
  id: "r1",
  organizationId: "org1",
  projectId: null,
  slug: "reviewer",
  name: "Reviewer",
  runtimeId: "rt-native-1",
  providerId: null,
  modelId: "claude-sonnet-4",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Review code strictly.",
  permissions: [],
  triggers: [],
  enabled: true,
}

test("NativeAgentAdapter executes via OpenAI-compatible gateway and emits usage + idle", async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input)
    if (url.endsWith("/v1/models")) {
      return new Response(JSON.stringify({ data: [{ id: "claude-sonnet-4" }] }), { status: 200 })
    }
    if (url.endsWith("/v1/chat/completions")) {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "VERDICT: approved" } }],
          usage: { prompt_tokens: 120, completion_tokens: 25 },
        }),
        { status: 200 },
      )
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new NativeAgentAdapter(mockFetch)
  const health = await adapter.checkHealth(config)
  assert.equal(health.ok, true)

  const started = await adapter.startSession({
    runtimeConfig: config,
    role,
    model: { providerId: "native", modelId: "claude-sonnet-4" },
    workspacePath: "/work/repo",
    title: "PR #3",
    prompt: "Review diff",
    timeoutMs: 1000,
  })

  const events = []
  for await (const ev of adapter.streamEvents(config, started.sessionId)) {
    events.push(ev)
  }

  assert.equal(events.some((e) => e.type === "message"), true)
  assert.equal(events.some((e) => e.type === "usage"), true)
  assert.equal(events[events.length - 1]?.type, "status")
})
