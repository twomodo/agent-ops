import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { runtimes } from "@/adapters/persistence/postgres/schema"
import { NativeAgentAdapter } from "@/adapters/runtimes/native/adapter"
import { OpenCodeAdapter } from "@/adapters/runtimes/opencode/adapter"
import { OpenHandsAdapter } from "@/adapters/runtimes/openhands/adapter"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import type { RuntimeKind } from "@/core/domain/types"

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
    .from(runtimes)
    .where(and(eq(runtimes.id, id), eq(runtimes.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ ok: false, details: "Runtime not found" }, { status: 404 })
  }

  let credentials: Record<string, string> | undefined
  if (row.credentialsEnc && process.env.ENCRYPTION_KEY) {
    const raw = await new AesGcmSecretStore(process.env.ENCRYPTION_KEY).decrypt(row.credentialsEnc)
    credentials = JSON.parse(raw) as Record<string, string>
  }

  const runtimeConfig = {
    id: row.id,
    kind: row.kind as RuntimeKind,
    endpointUrl: row.endpointUrl,
    credentials,
  }

  if (row.kind === "opencode") {
    return NextResponse.json(await new OpenCodeAdapter().checkHealth(runtimeConfig))
  }
  if (row.kind === "openhands") {
    return NextResponse.json(await new OpenHandsAdapter().checkHealth(runtimeConfig))
  }
  if (row.kind === "native") {
    return NextResponse.json(await new NativeAgentAdapter().checkHealth(runtimeConfig))
  }

  return NextResponse.json({
    ok: true,
    details: `Runtime kind "${row.kind}" configured (no HTTP health endpoint)`,
  })
}
