import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, observabilitySinks } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

const patchSchema = z.object({ enabled: z.boolean() })

export async function PATCH(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 })

  const org = await ensureDefaultOrganization()
  const db = getDb()
  const [updated] = await db
    .update(observabilitySinks)
    .set({ enabled: parsed.data.enabled })
    .where(and(eq(observabilitySinks.id, id), eq(observabilitySinks.organizationId, org.id)))
    .returning({ id: observabilitySinks.id })

  if (!updated) return NextResponse.json({ error: "Sink not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [deleted] = await db
    .delete(observabilitySinks)
    .where(and(eq(observabilitySinks.id, id), eq(observabilitySinks.organizationId, org.id)))
    .returning({ id: observabilitySinks.id, name: observabilitySinks.name })

  if (!deleted) return NextResponse.json({ error: "Sink not found" }, { status: 404 })

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "observability_sink.deleted",
    targetType: "observability_sink",
    targetId: id,
    metadataJson: { name: deleted.name },
  })

  return NextResponse.json({ ok: true })
}
