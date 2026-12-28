import type { HealthResult, IngressTunnelPort, TunnelConfig } from "@/core/ports"

export class CloudflareTunnelAdapter implements IngressTunnelPort {
  readonly kind = "cloudflare" as const

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async validateConfig(config: TunnelConfig): Promise<{ readonly ok: boolean; readonly error?: string }> {
    if (!config.publicUrl) {
      return { ok: false, error: "Cloudflare tunnel requires publicUrl" }
    }
    try {
      const parsed = new URL(config.publicUrl)
      if (parsed.protocol !== "https:") {
        return { ok: false, error: "Cloudflare tunnel publicUrl must use https" }
      }
      return { ok: true }
    } catch {
      return { ok: false, error: "Invalid Cloudflare tunnel publicUrl" }
    }
  }

  async getPublicBaseUrl(config: TunnelConfig): Promise<string | null> {
    return config.publicUrl ? config.publicUrl.replace(/\/+$/, "") : null
  }

  async checkHealth(config: TunnelConfig): Promise<HealthResult & { readonly publicUrl?: string }> {
    const validation = await this.validateConfig(config)
    if (!validation.ok) {
      return { ok: false, details: validation.error }
    }
    const baseUrl = (await this.getPublicBaseUrl(config))!
    try {
      const res = await this.fetchFn(`${baseUrl}/api/health`)
      return { ok: res.ok, publicUrl: baseUrl, details: `HTTP ${res.status}` }
    } catch (error) {
      return {
        ok: false,
        publicUrl: baseUrl,
        details: error instanceof Error ? error.message : "Cloudflare tunnel unreachable",
      }
    }
  }
}
