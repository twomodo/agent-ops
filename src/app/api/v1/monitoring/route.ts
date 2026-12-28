import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { LangfuseAdapter } from "@/adapters/observability/langfuse"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { observabilitySinks } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const createSinkSchema = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum(["langfuse", "otel"]),
  endpointUrl: z.string().trim().url(),
  publicKey: z.string().trim().optional(),
  secretKey: z.string().trim().optional(),
  enabled: z.boolean().default(true),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: observabilitySinks.id,
      name: observabilitySinks.name,
      kind: observabilitySinks.kind,
      endpointUrl: observabilitySinks.endpointUrl,
      enabled: observabilitySinks.enabled,
      hasCredentials: observabilitySinks.credentialsEnc,
      createdAt: observabilitySinks.createdAt,
    })
    .from(observabilitySinks)
    .where(eq(observabilitySinks.organizationId, org.id))
    .orderBy(desc(observabilitySinks.createdAt))

  return NextResponse.json({
    sinks: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      endpointUrl: r.endpointUrl,
      enabled: r.enabled,
      hasCredentials: Boolean(r.hasCredentials),
      createdAt: r.createdAt,
    })),
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createSinkSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid observability sink payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  let credentialsEnc: string | null = null
  if (parsed.data.publicKey || parsed.data.secretKey) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
    }
    credentialsEnc = await new AesGcmSecretStore(key).encrypt(
      JSON.stringify({
        publicKey: parsed.data.publicKey ?? "",
        secretKey: parsed.data.secretKey ?? "",
      }),
    )
  }

  let healthNote = "saved"
  if (parsed.data.kind === "langfuse") {
    const adapter = new LangfuseAdapter({
      id: "probe",
      kind: "langfuse",
      endpointUrl: parsed.data.endpointUrl,
      credentials: {
        publicKey: parsed.data.publicKey ?? "",
        secretKey: parsed.data.secretKey ?? "",
      },
    })
    const health = await adapter.checkHealth()
    healthNote = health.ok ? "healthy" : `saved (${health.details ?? "unreachable"})`
  }

  const [created] = await db
    .insert(observabilitySinks)
    .values({
      organizationId: org.id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      endpointUrl: parsed.data.endpointUrl,
      credentialsEnc,
      enabled: parsed.data.enabled,
    })
    .returning({
      id: observabilitySinks.id,
      name: observabilitySinks.name,
      kind: observabilitySinks.kind,
      endpointUrl: observabilitySinks.endpointUrl,
      enabled: observabilitySinks.enabled,
    })

  return NextResponse.json({ sink: created, healthNote }, { status: 201 })
}
