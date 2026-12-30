import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole } from "@/core/domain/types"
import type { RuntimeConfig } from "@/core/ports"
import { OpenCodeAdapter } from "./adapter"

const runtimeConfig: RuntimeConfig = {
  id: "rt-1",
  kind: "opencode",
  endpointUrl: "http://opencode.local:4096",
  credentials: { password: "secret" },
}

const coderRole: AgentRole = {
  id: "role-1",
  organizationId: "org-1",
  projectId: null,
  slug: "coder",
  name: "Coder",
  runtimeId: "rt-1",
  providerId: null,
  modelId: "opus",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Implement issue",
  permissions: [],
  triggers: ["agent:coder"],
  enabled: true,
}

test("OpenCodeAdapter refuses to start session when requested model is unavailable", async () => {
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        providers: [{ id: "opencode", models: { "free-default": { id: "free-default" } } }],
      }),
      { status: 200 },
    )) as typeof fetch

  const adapter = new OpenCodeAdapter(mockFetch, 1)
  await assert.rejects(
    () =>
      adapter.startSession({
        runtimeConfig,
        role: coderRole,
        model: { providerId: "claude-agent", modelId: "opus" },
        workspacePath: "/work/repo",
        title: "Issue #1",
        prompt: "Fix bug",
        timeoutMs: 1000,
      }),
    /not available/,
  )
})

test("OpenCodeAdapter starts session with provider/system injection and streams real v1.19 events", async () => {
  const calls: string[] = []
  const promptBodies: Record<string, unknown>[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const parsed = new URL(String(input))
    calls.push(`${init?.method ?? "GET"} ${parsed.pathname}`)
    if (parsed.pathname === "/global/health") {
      return new Response(JSON.stringify({ healthy: true, version: "1.19.6" }), { status: 200 })
    }
    if (parsed.pathname.startsWith("/auth/") || parsed.pathname === "/global/config") {
      return new Response("true", { status: 200 })
    }
    if (parsed.pathname === "/config/providers") {
      return new Response(
        JSON.stringify({
          providers: [{ id: "claude-agent", models: { opus: { id: "opus" } } }],
        }),
        { status: 200 },
      )
    }
    if (parsed.pathname === "/session") {
      return new Response(JSON.stringify({ id: "ses_42" }), { status: 200 })
    }
    if (parsed.pathname === "/session/ses_42/prompt_async") {
      promptBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
      return new Response(null, { status: 204 })
    }
    if (parsed.pathname === "/session/ses_42/message") {
      return new Response(
        JSON.stringify([
          {
            info: {
              id: "msg_1",
              role: "assistant",
              providerID: "claude-agent",
              modelID: "opus",
              tokens: { input: 120, output: 45 },
              time: { created: 150, completed: 200 },
            },
            parts: [
              { id: "p1", type: "tool", tool: "edit_file", state: { status: "running" } },
              { id: "p2", type: "tool", tool: "edit_file", state: { status: "completed", output: "ok" } },
              { id: "p3", type: "text", text: "Done implementing." },
            ],
          },
        ]),
        { status: 200 },
      )
    }
    if (parsed.pathname === "/session/status") {
      return new Response(JSON.stringify({ ses_42: { type: "idle" } }), { status: 200 })
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new OpenCodeAdapter(mockFetch, 1)
  const health = await adapter.checkHealth(runtimeConfig)
  assert.equal(health.ok, true)

  const started = await adapter.startSession({
    runtimeConfig,
    role: coderRole,
    model: { providerId: "claude-agent", modelId: "opus" },
    provider: {
      id: "prov-1",
      kind: "litellm",
      baseUrl: "https://litellm.example.local",
      apiKey: "sk-test",
    },
    workspacePath: "/work/repo",
    title: "Issue #1",
    prompt: "Fix bug",
    timeoutMs: 1000,
  })
  assert.equal(started.sessionId, "ses_42")
  assert.equal(promptBodies[0]?.system, "Implement issue")
  assert.ok(calls.includes("PUT /auth/claude-agent"))
  assert.ok(calls.includes("PATCH /global/config"))

  const events = []
  for await (const ev of adapter.streamEvents(runtimeConfig, started.sessionId)) {
    events.push(ev)
  }

  assert.deepEqual(
    events.map((e) => e.type),
    ["status", "tool_call", "tool_result", "message", "usage", "status"],
  )
})

test("OpenCodeAdapter passes ?directory= on polling and waits through initial startup race", async () => {
  const statusQueries: string[] = []
  let pollCount = 0
  const mockFetch = (async (input: string | URL) => {
    const parsed = new URL(String(input))
    if (parsed.pathname === "/config/providers") {
      return new Response(
        JSON.stringify({ providers: [{ id: "litellm", models: { "gpt-4o": { id: "gpt-4o" } } }] }),
        { status: 200 },
      )
    }
    if (parsed.pathname === "/session") {
      return new Response(JSON.stringify({ id: "ses_dir" }), { status: 200 })
    }
    if (parsed.pathname === "/session/ses_dir/prompt_async") {
      return new Response(null, { status: 204 })
    }
    if (parsed.pathname === "/session/status") {
      statusQueries.push(parsed.search)
      pollCount += 1
      // Poll 1: empty (startup race before busy), Poll 2: busy, Poll 3: idle
      if (pollCount === 1) return new Response(JSON.stringify({}), { status: 200 })
      if (pollCount === 2) return new Response(JSON.stringify({ ses_dir: { type: "busy" } }), { status: 200 })
      return new Response(JSON.stringify({ ses_dir: { type: "idle" } }), { status: 200 })
    }
    if (parsed.pathname === "/session/ses_dir/message") {
      if (pollCount < 2) return new Response(JSON.stringify([]), { status: 200 })
      return new Response(
        JSON.stringify([
          {
            info: { id: "m1", role: "assistant", time: { created: 100, completed: 200 } },
            parts: [{ id: "p1", type: "text", text: "Finished edits." }],
          },
        ]),
        { status: 200 },
      )
    }
    return new Response("ok", { status: 200 })
  }) as typeof fetch

  const adapter = new OpenCodeAdapter(mockFetch, 1)
  const started = await adapter.startSession({
    runtimeConfig,
    role: coderRole,
    model: { providerId: "litellm", modelId: "gpt-4o" },
    workspacePath: "/work/agent-ops/issue-22",
    title: "Issue #22",
    prompt: "Fix link",
    timeoutMs: 1000,
  })

  const events = []
  for await (const ev of adapter.streamEvents(runtimeConfig, started.sessionId)) {
    events.push(ev)
  }

  assert.equal(statusQueries.length, 3)
  assert.ok(statusQueries.every((q) => q === "?directory=%2Fwork%2Fagent-ops%2Fissue-22"))
  assert.equal(events.some((e) => e.type === "message" && e.text === "Finished edits."), true)
})
