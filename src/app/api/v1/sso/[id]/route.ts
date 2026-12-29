import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, ssoProviders } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function DELETE(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [deleted] = await db
    .delete(ssoProviders)
    .where(and(eq(ssoProviders.id, id), eq(ssoProviders.organizationId, org.id)))
    .returning({ id: ssoProviders.id, issuerUrl: ssoProviders.issuerUrl })

  if (!deleted) return NextResponse.json({ error: "SSO provider not found" }, { status: 404 })

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "sso_provider.deleted",
    targetType: "sso_provider",
    targetId: id,
    metadataJson: { issuerUrl: deleted.issuerUrl },
  })

  return NextResponse.json({ ok: true })
}
