import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, runtimes } from "@/adapters/persistence/postgres/schema"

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
    .update(runtimes)
    .set({ enabled: parsed.data.enabled })
    .where(and(eq(runtimes.id, id), eq(runtimes.organizationId, org.id)))
    .returning({ id: runtimes.id })

  if (!updated) return NextResponse.json({ error: "Runtime not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  try {
    const [deleted] = await db
      .delete(runtimes)
      .where(and(eq(runtimes.id, id), eq(runtimes.organizationId, org.id)))
      .returning({ id: runtimes.id, name: runtimes.name })

    if (!deleted) return NextResponse.json({ error: "Runtime not found" }, { status: 404 })

    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "runtime.deleted",
      targetType: "runtime",
      targetId: id,
      metadataJson: { name: deleted.name },
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json(
      { error: "Cannot delete runtime while agent roles still reference it" },
      { status: 409 },
    )
  }
}
