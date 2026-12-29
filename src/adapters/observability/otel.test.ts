import assert from "node:assert/strict"
import test from "node:test"
import type { ObservabilityConfig, TraceContext } from "@/core/ports"
import { CompositeObservabilityAdapter } from "./composite"
import { OtelAdapter } from "./otel"

const cfg: ObservabilityConfig = {
  id: "obs-otel-1",
  kind: "otel",
  endpointUrl: "https://otel.example.local",
  credentials: { secretKey: "bearer-secret-token" },
}

const traceCtx: TraceContext = {
  traceId: "run-c58715ee-8903-4adc-aec2-cb96fe467d84",
  runId: "c58715ee-8903-4adc-aec2-cb96fe467d84",
  organizationId: "org-1",
  projectSlug: "agent-ops",
  agentRole: "coder",
  runtimeKind: "opencode",
  workItemRef: "14",
}

test("OtelAdapter exports redacted OTLP traces and scores to /v1/traces", async () => {
  const bodies: unknown[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/v1/traces")) {
      bodies.push(JSON.parse(String(init?.body ?? "{}")))
      return new Response("{}", { status: 200 })
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new OtelAdapter(cfg, mockFetch)
  const health = await adapter.checkHealth()
  assert.equal(health.ok, true)

  await adapter.startRunTrace(traceCtx, { apiKey: "secret-should-redact" })
  await adapter.recordScore(traceCtx, { name: "review_verdict", value: 1, comment: "approved" })
  await adapter.endRunTrace(traceCtx, { status: "succeeded", durationMs: 1200 })

  assert.equal(bodies.length, 4)
  const startSerialized = JSON.stringify(bodies[1])
  assert.ok(!startSerialized.includes("secret-should-redact"))
  assert.ok(startSerialized.includes("[REDACTED]"))
})

test("CompositeObservabilityAdapter fans out to multiple sinks and returns first externalUrl", async () => {
  let called = 0
  const sinkA = {
    kind: "langfuse" as const,
    checkHealth: async () => ({ ok: true, details: "lf ok" }),
    startRunTrace: async () => {
      called += 1
      return { externalUrl: "https://langfuse.example/trace/123" }
    },
    recordEvent: async () => {
      called += 1
    },
    recordScore: async () => {
      called += 1
    },
    endRunTrace: async () => {
      called += 1
    },
  }
  const sinkB = {
    kind: "otel" as const,
    checkHealth: async () => ({ ok: true, details: "otel ok" }),
    startRunTrace: async () => {
      called += 1
      return {}
    },
    recordEvent: async () => {
      called += 1
    },
    recordScore: async () => {
      called += 1
    },
    endRunTrace: async () => {
      called += 1
    },
  }

  const composite = new CompositeObservabilityAdapter([sinkA, sinkB])
  const started = await composite.startRunTrace(traceCtx)
  assert.equal(started.externalUrl, "https://langfuse.example/trace/123")
  assert.equal(called, 2)
})
