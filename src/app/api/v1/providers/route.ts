import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { providers } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const createProviderSchema = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum([
    "litellm",
    "openrouter",
    "anthropic_api",
    "openai_api",
    "claude_sub",
    "openai_sub",
    "ollama",
  ]),
  baseUrl: z.string().trim().optional(),
  apiKeyOrToken: z.string().trim().optional(),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: providers.id,
      name: providers.name,
      kind: providers.kind,
      baseUrl: providers.baseUrl,
      status: providers.status,
      hasCredentials: providers.credentialsEnc,
      createdAt: providers.createdAt,
    })
    .from(providers)
    .where(eq(providers.organizationId, org.id))
    .orderBy(desc(providers.createdAt))

  return NextResponse.json({
    providers: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      baseUrl: r.baseUrl,
      status: r.status,
      hasCredentials: Boolean(r.hasCredentials),
      createdAt: r.createdAt,
    })),
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createProviderSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid provider payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  let credentialsEnc: string | null = null
  if (parsed.data.apiKeyOrToken) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
    }
    credentialsEnc = await new AesGcmSecretStore(key).encrypt(
      JSON.stringify({ token: parsed.data.apiKeyOrToken }),
    )
  }

  const [created] = await db
    .insert(providers)
    .values({
      organizationId: org.id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      baseUrl: parsed.data.baseUrl || null,
      credentialsEnc,
      status: "configured",
    })
    .returning({
      id: providers.id,
      name: providers.name,
      kind: providers.kind,
      baseUrl: providers.baseUrl,
      status: providers.status,
    })

  return NextResponse.json({ provider: created }, { status: 201 })
}
