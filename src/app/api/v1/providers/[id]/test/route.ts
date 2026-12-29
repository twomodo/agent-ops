import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { providers } from "@/adapters/persistence/postgres/schema"
import { NativeAgentAdapter } from "@/adapters/runtimes/native/adapter"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

export async function POST(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [row] = await db
    .select()
    .from(providers)
    .where(and(eq(providers.id, id), eq(providers.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ ok: false, details: "Provider not found" }, { status: 404 })
  }

  let token = ""
  if (row.credentialsEnc && process.env.ENCRYPTION_KEY) {
    const raw = await new AesGcmSecretStore(process.env.ENCRYPTION_KEY).decrypt(row.credentialsEnc)
    token = (JSON.parse(raw) as { token?: string }).token ?? ""
  }

  if (!row.baseUrl) {
    return NextResponse.json({
      ok: Boolean(token),
      details: token ? "Credentials stored (no gateway URL to probe)" : "Missing baseUrl and credentials",
    })
  }

  const health = await new NativeAgentAdapter().checkHealth({
    id: row.id,
    kind: "native",
    endpointUrl: row.baseUrl,
    credentials: token ? { apiKey: token } : undefined,
  })

  await db
    .update(providers)
    .set({ status: health.ok ? "healthy" : "error", lastCheckedAt: new Date() })
    .where(and(eq(providers.id, id), eq(providers.organizationId, org.id)))

  return NextResponse.json(health)
}
