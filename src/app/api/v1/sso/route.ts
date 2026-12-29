import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, ssoProviders } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const createSsoSchema = z.object({
  kind: z.enum(["oidc", "oauth2"]).default("oidc"),
  issuerUrl: z.string().trim().url(),
  clientId: z.string().trim().min(2).max(200),
  clientSecret: z.string().trim().min(2),
  enabled: z.boolean().default(true),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: ssoProviders.id,
      kind: ssoProviders.kind,
      issuerUrl: ssoProviders.issuerUrl,
      clientId: ssoProviders.clientId,
      enabled: ssoProviders.enabled,
      createdAt: ssoProviders.createdAt,
    })
    .from(ssoProviders)
    .where(eq(ssoProviders.organizationId, org.id))
    .orderBy(desc(ssoProviders.createdAt))

  return NextResponse.json({ ssoProviders: rows })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createSsoSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid SSO provider payload" }, { status: 400 })
  }

  const key = process.env.ENCRYPTION_KEY
  if (!key || key.length < 16) {
    return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
  }

  const clientSecretEnc = await new AesGcmSecretStore(key).encrypt(parsed.data.clientSecret)

  let discoveryStatus = "saved"
  if (parsed.data.kind === "oidc") {
    const discoveryUrl = `${parsed.data.issuerUrl.replace(/\/+$/, "")}/.well-known/openid-configuration`
    try {
      const res = await fetch(discoveryUrl)
      discoveryStatus = res.ok ? "oidc_verified" : `saved (discovery HTTP ${res.status})`
    } catch {
      discoveryStatus = "saved (discovery unreachable)"
    }
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [created] = await db
    .insert(ssoProviders)
    .values({
      organizationId: org.id,
      kind: parsed.data.kind,
      issuerUrl: parsed.data.issuerUrl,
      clientId: parsed.data.clientId,
      clientSecretEnc,
      enabled: parsed.data.enabled,
    })
    .returning({
      id: ssoProviders.id,
      kind: ssoProviders.kind,
      issuerUrl: ssoProviders.issuerUrl,
      clientId: ssoProviders.clientId,
      enabled: ssoProviders.enabled,
    })

  if (created) {
    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "sso_provider.created",
      targetType: "sso_provider",
      targetId: created.id,
      metadataJson: { kind: created.kind, issuerUrl: created.issuerUrl },
    })
  }

  return NextResponse.json({ ssoProvider: created, discoveryStatus }, { status: 201 })
}
