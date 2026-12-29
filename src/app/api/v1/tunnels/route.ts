import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, tunnels } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import { CloudflareTunnelAdapter } from "@/adapters/tunnels/cloudflare"
import { DirectIngressAdapter } from "@/adapters/tunnels/direct"
import { NgrokTunnelAdapter } from "@/adapters/tunnels/ngrok"

export const dynamic = "force-dynamic"

const createTunnelSchema = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum(["direct", "cloudflare", "ngrok", "tailscale"]),
  publicUrl: z.string().trim().optional(),
  authToken: z.string().trim().optional(),
  enabled: z.boolean().default(true),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: tunnels.id,
      name: tunnels.name,
      kind: tunnels.kind,
      publicUrl: tunnels.publicUrl,
      enabled: tunnels.enabled,
      hasToken: tunnels.configEnc,
      createdAt: tunnels.createdAt,
    })
    .from(tunnels)
    .where(eq(tunnels.organizationId, org.id))
    .orderBy(desc(tunnels.createdAt))

  return NextResponse.json({
    tunnels: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      publicUrl: r.publicUrl,
      enabled: r.enabled,
      hasToken: Boolean(r.hasToken),
      createdAt: r.createdAt,
    })),
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createTunnelSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid tunnel payload" }, { status: 400 })
  }

  const tunnelConfig = {
    id: "validate",
    kind: parsed.data.kind,
    publicUrl: parsed.data.publicUrl ?? null,
  }

  if (parsed.data.kind === "direct") {
    const valid = await new DirectIngressAdapter().validateConfig(tunnelConfig)
    if (!valid.ok) return NextResponse.json({ error: valid.error }, { status: 400 })
  } else if (parsed.data.kind === "cloudflare") {
    const valid = await new CloudflareTunnelAdapter().validateConfig(tunnelConfig)
    if (!valid.ok) return NextResponse.json({ error: valid.error }, { status: 400 })
  } else if (parsed.data.kind === "ngrok") {
    const valid = await new NgrokTunnelAdapter().validateConfig(tunnelConfig)
    if (!valid.ok) return NextResponse.json({ error: valid.error }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  let configEnc: string | null = null
  if (parsed.data.authToken) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
    }
    configEnc = await new AesGcmSecretStore(key).encrypt(
      JSON.stringify({ token: parsed.data.authToken }),
    )
  }

  const [created] = await db
    .insert(tunnels)
    .values({
      organizationId: org.id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      publicUrl: parsed.data.publicUrl || null,
      configEnc,
      enabled: parsed.data.enabled,
    })
    .returning({
      id: tunnels.id,
      name: tunnels.name,
      kind: tunnels.kind,
      publicUrl: tunnels.publicUrl,
      enabled: tunnels.enabled,
    })

  if (created) {
    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "tunnel.created",
      targetType: "tunnel",
      targetId: created.id,
      metadataJson: { name: created.name, kind: created.kind },
    })
  }

  return NextResponse.json({ tunnel: created }, { status: 201 })
}
