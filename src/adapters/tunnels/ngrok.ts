import type { HealthResult, IngressTunnelPort, TunnelConfig } from "@/core/ports"

export class NgrokTunnelAdapter implements IngressTunnelPort {
  readonly kind = "ngrok" as const

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async validateConfig(config: TunnelConfig): Promise<{ readonly ok: boolean; readonly error?: string }> {
    if (!config.publicUrl) {
      return { ok: true }
    }
    try {
      const parsed = new URL(config.publicUrl)
      if (parsed.protocol !== "https:") {
        return { ok: false, error: "ngrok publicUrl must use https" }
      }
      return { ok: true }
    } catch {
      return { ok: false, error: "Invalid ngrok publicUrl" }
    }
  }

  async getPublicBaseUrl(config: TunnelConfig): Promise<string | null> {
    if (config.publicUrl) return config.publicUrl.replace(/\/+$/, "")
    const apiUrl = String(config.config?.agentApiUrl ?? "http://tunnel-ngrok:4040")
    try {
      const res = await this.fetchFn(`${apiUrl.replace(/\/+$/, "")}/api/tunnels`)
      if (!res.ok) return null
      const json = (await res.json()) as { tunnels?: Array<{ public_url?: string }> }
      const httpsTunnel = json.tunnels?.find((t) => t.public_url?.startsWith("https://"))
      return httpsTunnel?.public_url?.replace(/\/+$/, "") ?? null
    } catch {
      return null
    }
  }

  async checkHealth(config: TunnelConfig): Promise<HealthResult & { readonly publicUrl?: string }> {
    const baseUrl = await this.getPublicBaseUrl(config)
    if (!baseUrl) {
      return { ok: false, details: "ngrok tunnel URL could not be resolved" }
    }
    try {
      const res = await this.fetchFn(`${baseUrl}/api/health`)
      return { ok: res.ok, publicUrl: baseUrl, details: `HTTP ${res.status}` }
    } catch (error) {
      return {
        ok: false,
        publicUrl: baseUrl,
        details: error instanceof Error ? error.message : "ngrok tunnel unreachable",
      }
    }
  }
}
