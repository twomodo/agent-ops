import assert from "node:assert/strict"
import test from "node:test"
import type { AgentRole } from "@/core/domain/types"
import type { RuntimeConfig } from "@/core/ports"
import { OpenHandsAdapter } from "./adapter"

const config: RuntimeConfig = {
  id: "rt-oh-1",
  kind: "openhands",
  endpointUrl: "http://openhands.local:3000",
  credentials: { token: "oh-secret" },
}

const role: AgentRole = {
  id: "r1",
  organizationId: "org1",
  projectId: null,
  slug: "coder",
  name: "Coder",
  runtimeId: "rt-oh-1",
  providerId: null,
  modelId: "claude-sonnet",
  fallbackPolicy: { mode: "fail_fast" },
  systemPrompt: "Follow AGENTS.md",
  permissions: [],
  triggers: [],
  enabled: true,
}

test("OpenHandsAdapter starts conversation and normalizes tool_call and finish events", async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input)
    if (url.endsWith("/api/options/models")) {
      return new Response(JSON.stringify(["anthropic/claude-sonnet"]), { status: 200 })
    }
    if (url.endsWith("/api/conversations")) {
      return new Response(JSON.stringify({ conversation_id: "conv-9" }), { status: 200 })
    }
    if (url.endsWith("/api/conversations/conv-9/events")) {
      return new Response(
        JSON.stringify([
          { id: 1, action: "run", message: "pnpm test", timestamp: "2026-01-01T00:00:01Z" },
          { id: 2, action: "finish", message: "Done", timestamp: "2026-01-01T00:00:02Z" },
        ]),
        { status: 200 },
      )
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new OpenHandsAdapter(mockFetch, 1)
  const models = await adapter.listModels(config)
  assert.equal(models[0]?.providerId, "anthropic")
  assert.equal(models[0]?.modelId, "claude-sonnet")

  const started = await adapter.startSession({
    runtimeConfig: config,
    role,
    model: { providerId: "anthropic", modelId: "claude-sonnet" },
    workspacePath: "/work/repo",
    title: "Issue #5",
    prompt: "Implement feature",
    timeoutMs: 1000,
  })
  assert.equal(started.sessionId, "conv-9")

  const events = []
  for await (const ev of adapter.streamEvents(config, started.sessionId)) {
    events.push(ev)
  }
  assert.equal(events[1]?.type, "tool_call")
  assert.equal(events[2]?.type, "status")
})
