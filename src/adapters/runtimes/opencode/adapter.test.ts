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
    new Response(JSON.stringify({ data: [{ providerID: "opencode", id: "free-default" }] }), {
      status: 200,
    })) as typeof fetch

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

test("OpenCodeAdapter starts session and streams normalized assistant and idle events", async () => {
  const calls: string[] = []
  const sessionBodies: Record<string, unknown>[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`)
    if (url.endsWith("/api/model")) {
      return new Response(JSON.stringify({ data: [{ providerID: "claude-agent", id: "opus" }] }), {
        status: 200,
      })
    }
    if (url.endsWith("/api/session")) {
      sessionBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
      return new Response(JSON.stringify({ data: { id: "sess-42" } }), { status: 200 })
    }
    if (url.endsWith("/api/session/sess-42/prompt")) {
      return new Response(JSON.stringify({ data: { time: { created: 100 } } }), { status: 200 })
    }
    if (url.includes("/api/session/sess-42/message")) {
      return new Response(
        JSON.stringify({
          data: [
            { id: "m2", type: "idle", outcome: "succeeded", time: { created: 200 } },
            {
              id: "m1",
              type: "assistant",
              model: { providerID: "claude-agent", id: "opus" },
              usage: { inputTokens: 120, outputTokens: 45 },
              time: { created: 150 },
              content: [
                { type: "tool_use", name: "edit_file", text: "Updated src/app.ts" },
                { type: "tool_result", name: "edit_file", output: "ok" },
                { type: "text", text: "Done implementing." },
              ],
            },
          ],
        }),
        { status: 200 },
      )
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new OpenCodeAdapter(mockFetch, 1)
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
  assert.equal(started.sessionId, "sess-42")
  assert.equal(sessionBodies[0]?.systemPrompt, "Implement issue")
  assert.deepEqual(sessionBodies[0]?.provider, {
    id: "prov-1",
    kind: "litellm",
    baseUrl: "https://litellm.example.local",
    apiKey: "sk-test",
  })

  const events = []
  for await (const ev of adapter.streamEvents(runtimeConfig, started.sessionId)) {
    events.push(ev)
  }

  assert.deepEqual(
    events.map((e) => e.type),
    ["status", "tool_call", "tool_result", "message", "usage", "status"],
  )
  assert.ok(calls.includes("POST /api/session"))
  assert.ok(calls.includes("POST /api/session/sess-42/prompt"))
})
