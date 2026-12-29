import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      metadata: auditLogs.metadataJson,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(eq(auditLogs.organizationId, org.id))
    .orderBy(desc(auditLogs.createdAt))
    .limit(20)

  return NextResponse.json({ logs: rows })
}
