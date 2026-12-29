import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, providers } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function DELETE(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [deleted] = await db
    .delete(providers)
    .where(and(eq(providers.id, id), eq(providers.organizationId, org.id)))
    .returning({ id: providers.id, name: providers.name })

  if (!deleted) {
    return NextResponse.json({ error: "Provider not found" }, { status: 404 })
  }

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "provider.deleted",
    targetType: "provider",
    targetId: id,
    metadataJson: { name: deleted.name },
  })

  return NextResponse.json({ ok: true })
}
