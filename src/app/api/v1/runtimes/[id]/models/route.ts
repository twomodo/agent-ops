import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { createRuntimeAdapter, decryptJsonCredentials } from "@/adapters/factory"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { runtimes } from "@/adapters/persistence/postgres/schema"
import type { RuntimeKind } from "@/core/domain/types"

export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [rt] = await db
    .select()
    .from(runtimes)
    .where(and(eq(runtimes.id, id), eq(runtimes.organizationId, org.id)))
    .limit(1)

  if (!rt) {
    return NextResponse.json({ error: "Runtime not found" }, { status: 404 })
  }

  try {
    const creds = await decryptJsonCredentials(rt.credentialsEnc)
    const adapter = createRuntimeAdapter(rt.kind as RuntimeKind)
    const models = await adapter.listModels({
      id: rt.id,
      kind: rt.kind as RuntimeKind,
      endpointUrl: rt.endpointUrl,
      credentials: creds,
    })

    return NextResponse.json({
      models: models.map((m) => ({
        id: rt.kind === "opencode" ? `${m.providerId}/${m.modelId}` : m.modelId,
        providerId: m.providerId,
        modelId: m.modelId,
        available: m.available,
      })),
    })
  } catch (error) {
    return NextResponse.json(
      {
        models: [],
        error: error instanceof Error ? error.message : "Failed to list runtime models",
      },
      { status: 200 },
    )
  }
}
