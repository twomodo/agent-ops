import assert from "node:assert/strict"
import test from "node:test"
import { CloudflareTunnelAdapter } from "./cloudflare"
import { DirectIngressAdapter } from "./direct"
import { NgrokTunnelAdapter } from "./ngrok"

test("DirectIngressAdapter validates and checks health of public URL", async () => {
  const mockFetch = (async () => new Response("ok", { status: 200 })) as typeof fetch
  const adapter = new DirectIngressAdapter(mockFetch)

  const valid = await adapter.validateConfig({
    id: "t1",
    kind: "direct",
    publicUrl: "https://agentops.example.com",
  })
  assert.equal(valid.ok, true)

  const health = await adapter.checkHealth({
    id: "t1",
    kind: "direct",
    publicUrl: "https://agentops.example.com/",
  })
  assert.equal(health.ok, true)
  assert.equal(health.publicUrl, "https://agentops.example.com")
})

test("CloudflareTunnelAdapter requires https publicUrl", async () => {
  const adapter = new CloudflareTunnelAdapter()
  const invalid = await adapter.validateConfig({
    id: "t2",
    kind: "cloudflare",
    publicUrl: "http://insecure.example.com",
  })
  assert.equal(invalid.ok, false)

  const valid = await adapter.validateConfig({
    id: "t2",
    kind: "cloudflare",
    publicUrl: "https://hooks.example.com",
  })
  assert.equal(valid.ok, true)
})

test("NgrokTunnelAdapter resolves public URL from local ngrok agent API", async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input)
    if (url.endsWith("/api/tunnels")) {
      return new Response(
        JSON.stringify({ tunnels: [{ public_url: "https://demo.ngrok-free.app" }] }),
        { status: 200 },
      )
    }
    return new Response("ok", { status: 200 })
  }) as typeof fetch

  const adapter = new NgrokTunnelAdapter(mockFetch)
  const health = await adapter.checkHealth({
    id: "t3",
    kind: "ngrok",
    publicUrl: null,
    config: { agentApiUrl: "http://ngrok.local:4040" },
  })
  assert.equal(health.ok, true)
  assert.equal(health.publicUrl, "https://demo.ngrok-free.app")
})
