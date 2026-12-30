import assert from "node:assert/strict"
import test from "node:test"
import type { ObservabilityConfig, TraceContext } from "@/core/ports"
import { LangfuseAdapter, redactText, redactUnknown, toOtelTraceId } from "./langfuse"

const cfg: ObservabilityConfig = {
  id: "obs-1",
  kind: "langfuse",
  endpointUrl: "https://langfuse.example.com",
  credentials: { publicKey: "pk-lf-test", secretKey: "sk-lf-test" },
}

const traceCtx: TraceContext = {
  traceId: "run-c58715ee-8903-4adc-aec2-cb96fe467d84",
  runId: "c58715ee-8903-4adc-aec2-cb96fe467d84",
  organizationId: "org-1",
  projectSlug: "agent-ops",
  agentRole: "coder",
  runtimeKind: "native",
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

test("toOtelTraceId converts UUID runId to 32-hex OTel traceId", () => {
  assert.equal(toOtelTraceId(traceCtx), "c58715ee89034adcaec2cb96fe467d84")
  const hashed = toOtelTraceId({ runId: "short", traceId: "trace-123" })
  assert.match(hashed, /^[0-9a-f]{32}$/)
})

test("LangfuseAdapter resolves and caches the project ID for v4 trace links", async () => {
  const projectRequests: Array<{ url: string; method?: string; authorization: string | null }> = []
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/public/projects")) {
      projectRequests.push({
        url,
        method: init?.method,
        authorization: new Headers(init?.headers).get("authorization"),
      })
      return Response.json({ data: [{ id: "project-1" }] })
    }
    assert.equal(url, "https://langfuse.example.com/api/public/otel/v1/traces")
    return Response.json({})
  }
  const adapter = new LangfuseAdapter({ ...cfg, endpointUrl: `${cfg.endpointUrl}/` }, mockFetch)

  const first = await adapter.startRunTrace(traceCtx)
  const second = await adapter.startRunTrace({
    ...traceCtx,
    runId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  })

  assert.equal(
    first.externalUrl,
    "https://langfuse.example.com/project/project-1/traces/c58715ee89034adcaec2cb96fe467d84",
  )
  assert.equal(
    second.externalUrl,
    "https://langfuse.example.com/project/project-1/traces/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  )
  assert.deepEqual(projectRequests, [
    {
      url: "https://langfuse.example.com/api/public/projects",
      method: "GET",
      authorization: `Basic ${Buffer.from("pk-lf-test:sk-lf-test").toString("base64")}`,
    },
  ])
})

test("LangfuseAdapter falls back to the legacy trace link when project discovery fails", async (t) => {
  const responses = {
    "endpoint unavailable": () => new Response(null, { status: 404 }),
    "network error": () => {
      throw new Error("connection refused")
    },
    "no projects": () => Response.json({ data: [] }),
  }

  for (const [name, respond] of Object.entries(responses)) {
    await t.test(name, async () => {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input)
        if (url.endsWith("/api/public/projects")) return respond()
        assert.equal(url, "https://langfuse.example.com/api/public/otel/v1/traces")
        return Response.json({})
      }
      const adapter = new LangfuseAdapter(cfg, mockFetch)

      const started = await adapter.startRunTrace(traceCtx)

      assert.equal(
        started.externalUrl,
        "https://langfuse.example.com/trace/c58715ee89034adcaec2cb96fe467d84",
      )
    })
  }
})

test("LangfuseAdapter exports OTLP traces and scores for Langfuse v4 with redaction", async () => {
  const otelBodies: unknown[] = []
  const scoreBodies: unknown[] = []
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/api/public/health")) {
      return new Response(JSON.stringify({ status: "OK" }), { status: 200 })
    }
    if (url.endsWith("/api/public/otel/v1/traces")) {
      otelBodies.push(JSON.parse(String(init?.body ?? "{}")))
      return new Response(JSON.stringify({}), { status: 200 })
    }
    if (url.endsWith("/api/public/scores")) {
      scoreBodies.push(JSON.parse(String(init?.body ?? "{}")))
      return new Response(JSON.stringify({ id: "score-1" }), { status: 200 })
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const adapter = new LangfuseAdapter(cfg, mockFetch)
  const health = await adapter.checkHealth()
  assert.equal(health.ok, true)

  await adapter.startRunTrace(traceCtx, { apiKey: "should-not-leak" })

  await adapter.recordEvent(traceCtx, {
    type: "message",
    role: "system",
    text: "Fix issue #42",
    at: "2026-01-01T00:00:00Z",
  })
  await adapter.recordEvent(traceCtx, {
    type: "message",
    role: "assistant",
    text: "Done implementing.",
    model: { providerId: "native", modelId: "chatgpt/gpt-6.2-sol" },
    at: "2026-01-01T00:00:02Z",
  })
  await adapter.recordEvent(traceCtx, {
    type: "usage",
    inputTokens: 100,
    outputTokens: 50,
    at: "2026-01-01T00:00:02Z",
  })
  await adapter.recordScore(traceCtx, { name: "review", value: 1, comment: "LGTM" })
  await adapter.endRunTrace(traceCtx, { status: "succeeded", durationMs: 2000 })

  assert.equal(otelBodies.length, 5)
  assert.equal(scoreBodies.length, 1)

  const serializedStart = JSON.stringify(otelBodies[0])
  assert.ok(!serializedStart.includes("should-not-leak"))
  assert.ok(serializedStart.includes("[REDACTED]"))
  assert.ok(serializedStart.includes("c58715ee89034adcaec2cb96fe467d84"))
})
