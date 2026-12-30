import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { enforceRole } from "@/adapters/auth/rbac"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { agentRoles, auditLogs } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  runtimeId: z.string().uuid().optional(),
  providerId: z.string().uuid().nullable().optional(),
  modelId: z.string().trim().min(1).max(120).optional(),
  fallbackModelId: z.string().trim().nullable().optional(),
  systemPrompt: z.string().trim().min(5).optional(),
  triggers: z.array(z.string().trim().min(1)).optional(),
})

export async function PATCH(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "member")
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const { id } = await context.params
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 })

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const updates: Partial<typeof agentRoles.$inferInsert> = {}
  if (parsed.data.enabled !== undefined) updates.enabled = parsed.data.enabled
  if (parsed.data.name !== undefined) updates.name = parsed.data.name
  if (parsed.data.runtimeId !== undefined) updates.runtimeId = parsed.data.runtimeId
  if (parsed.data.providerId !== undefined) updates.providerId = parsed.data.providerId
  if (parsed.data.modelId !== undefined) updates.modelId = parsed.data.modelId
  if (parsed.data.fallbackModelId !== undefined) {
    updates.fallbackModelId = parsed.data.fallbackModelId || null
  }
  if (parsed.data.systemPrompt !== undefined) updates.systemPrompt = parsed.data.systemPrompt
  if (parsed.data.triggers !== undefined) updates.triggersJson = parsed.data.triggers

  const [updated] = await db
    .update(agentRoles)
    .set(updates)
    .where(and(eq(agentRoles.id, id), eq(agentRoles.organizationId, org.id)))
    .returning({ id: agentRoles.id, slug: agentRoles.slug })

  if (!updated) return NextResponse.json({ error: "Role not found" }, { status: 404 })

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "role.updated",
    targetType: "agent_role",
    targetId: id,
    metadataJson: { slug: updated.slug },
  })

  return NextResponse.json({ ok: true })
}

export async function DELETE(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "admin")
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  try {
    const [deleted] = await db
      .delete(agentRoles)
      .where(and(eq(agentRoles.id, id), eq(agentRoles.organizationId, org.id)))
      .returning({ id: agentRoles.id, slug: agentRoles.slug })

    if (!deleted) return NextResponse.json({ error: "Role not found" }, { status: 404 })

    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "role.deleted",
      targetType: "agent_role",
      targetId: id,
      metadataJson: { slug: deleted.slug },
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json(
      { error: "Cannot delete role while historical runs still reference it. Disable the role instead." },
      { status: 409 },
    )
  }
}
