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

test("NativeAgentAdapter uses role AI Provider when runtime has no endpoint or credentials", async () => {
  let capturedUrl = ""
  let capturedAuth = ""
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    capturedUrl = String(input)
    capturedAuth = new Headers(init?.headers).get("authorization") ?? ""
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "Plan ready." } }],
        usage: { prompt_tokens: 40, completion_tokens: 10 },
      }),
      { status: 200 },
    )
  }) as typeof fetch

  const bareRuntime: RuntimeConfig = {
    id: "rt-native-bare",
    kind: "native",
    endpointUrl: null,
  }

  const adapter = new NativeAgentAdapter(mockFetch)
  const health = await adapter.checkHealth(bareRuntime)
  assert.equal(health.ok, true)
  assert.deepEqual(await adapter.listModels(bareRuntime), [])

  const started = await adapter.startSession({
    runtimeConfig: bareRuntime,
    role,
    model: { providerId: "litellm", modelId: "gpt-4o" },
    provider: {
      id: "prov-1",
      kind: "litellm",
      baseUrl: "https://litellm.example.com/v1/",
      apiKey: "sk-provider-secret",
    },
    workspacePath: "/work/repo",
    title: "Issue #1",
    prompt: "Plan the work",
    timeoutMs: 1000,
  })

  assert.equal(capturedUrl, "https://litellm.example.com/v1/chat/completions")
  assert.equal(capturedAuth, "Bearer sk-provider-secret")
  const events = []
  for await (const ev of adapter.streamEvents(bareRuntime, started.sessionId)) {
    events.push(ev)
  }
  assert.equal(events.some((e) => e.type === "message" && e.text === "Plan ready."), true)
})
