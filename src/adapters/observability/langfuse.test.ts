import assert from "node:assert/strict"
import test from "node:test"
import type { ObservabilityConfig, TraceContext } from "@/core/ports"
import { LangfuseAdapter, redactText, redactUnknown } from "./langfuse"

const cfg: ObservabilityConfig = {
  id: "obs-1",
  kind: "langfuse",
  endpointUrl: "https://langfuse.example.com",
  credentials: { publicKey: "pk-lf-test", secretKey: "sk-lf-test" },
}

const traceCtx: TraceContext = {
  traceId: "trace-123",
  runId: "run-1",
  organizationId: "org-1",
  projectSlug: "agent-ops",
  agentRole: "coder",
  runtimeKind: "opencode",
  workItemRef: "42",
}

test("LangfuseAdapter redacts secrets from strings and nested objects", () => {
  assert.equal(redactText("using token glpat-abcdef1234567890 here"), "using token [REDACTED] here")
  const clean = redactUnknown({ apiKey: "secret", nested: { text: "Bearer eyJhbGciOiJIUzI1NiJ9" } }) as {
    apiKey: string
    nested: { text: string }
  }
  assert.equal(clean.apiKey, "[REDACTED]")
  assert.equal(clean.nested.text, "[REDACTED]")
})

test("LangfuseAdapter checks health and emits redacted trace ingestion batches", async () => {
  const bodies: unknown[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/api/public/health")) {
      return new Response(JSON.stringify({ status: "OK" }), { status: 200 })
    }
    if (url.endsWith("/api/public/ingestion")) {
      bodies.push(JSON.parse(String(init?.body ?? "{}")))
      return new Response(JSON.stringify({ successes: [] }), { status: 207 })
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new LangfuseAdapter(cfg, mockFetch)
  const health = await adapter.checkHealth()
  assert.equal(health.ok, true)

  const started = await adapter.startRunTrace(traceCtx, { apiKey: "should-not-leak" })
  assert.equal(started.externalUrl, "https://langfuse.example.com/trace/trace-123")

  const serialized = JSON.stringify(bodies[0])
  assert.ok(!serialized.includes("should-not-leak"))
  assert.ok(serialized.includes("[REDACTED]"))
})
