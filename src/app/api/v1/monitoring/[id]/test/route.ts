import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { LangfuseAdapter } from "@/adapters/observability/langfuse"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { observabilitySinks } from "@/adapters/persistence/postgres/schema"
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
    .from(observabilitySinks)
    .where(and(eq(observabilitySinks.id, id), eq(observabilitySinks.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ ok: false, details: "Sink not found" }, { status: 404 })
  }

  let credentials: Record<string, string> | undefined
  if (row.credentialsEnc && process.env.ENCRYPTION_KEY) {
    const raw = await new AesGcmSecretStore(process.env.ENCRYPTION_KEY).decrypt(row.credentialsEnc)
    credentials = JSON.parse(raw) as Record<string, string>
  }

  if (row.kind === "langfuse") {
    const adapter = new LangfuseAdapter({
      id: row.id,
      kind: "langfuse",
      endpointUrl: row.endpointUrl,
      credentials,
    })
    return NextResponse.json(await adapter.checkHealth())
  }

  if (!row.endpointUrl) {
    return NextResponse.json({ ok: false, details: "Missing endpointUrl" })
  }

  try {
    const res = await fetch(row.endpointUrl, { method: "HEAD" })
    return NextResponse.json({ ok: res.ok || res.status === 405, details: `HTTP ${res.status}` })
  } catch (error) {
    return NextResponse.json({
      ok: false,
      details: error instanceof Error ? error.message : "OTLP endpoint unreachable",
    })
  }
}
