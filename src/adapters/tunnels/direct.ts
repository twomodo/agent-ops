import type { HealthResult, IngressTunnelPort, TunnelConfig } from "@/core/ports"

export class DirectIngressAdapter implements IngressTunnelPort {
  readonly kind = "direct" as const

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async validateConfig(config: TunnelConfig): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const url = config.publicUrl ?? process.env.APP_URL
    if (!url) {
      return { ok: false, error: "publicUrl or APP_URL must be configured for direct ingress" }
    }
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, error: "URL must use http or https" }
      }
      return { ok: true }
    } catch {
      return { ok: false, error: "Invalid public URL" }
    }
  }

  async getPublicBaseUrl(config: TunnelConfig): Promise<string | null> {
    const raw = config.publicUrl ?? process.env.APP_URL ?? null
    return raw ? raw.replace(/\/+$/, "") : null
  }

  async checkHealth(config: TunnelConfig): Promise<HealthResult & { readonly publicUrl?: string }> {
    const baseUrl = await this.getPublicBaseUrl(config)
    if (!baseUrl) {
      return { ok: false, details: "Direct ingress URL is not configured" }
    }
    try {
      const res = await this.fetchFn(`${baseUrl}/api/health`)
      return { ok: res.ok, publicUrl: baseUrl, details: `HTTP ${res.status}` }
    } catch (error) {
      return {
        ok: false,
        publicUrl: baseUrl,
        details: error instanceof Error ? error.message : "Health check failed",
      }
    }
  }
}
