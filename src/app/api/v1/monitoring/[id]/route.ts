import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { enforceRole } from "@/adapters/auth/rbac"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, observabilitySinks } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  endpointUrl: z.string().trim().url().optional(),
  publicKey: z.string().trim().optional(),
  secretKey: z.string().trim().optional(),
})

export async function PATCH(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "admin")
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const { id } = await context.params
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 })

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const updates: Partial<typeof observabilitySinks.$inferInsert> = {}
  if (parsed.data.enabled !== undefined) updates.enabled = parsed.data.enabled
  if (parsed.data.name !== undefined) updates.name = parsed.data.name
  if (parsed.data.endpointUrl !== undefined) updates.endpointUrl = parsed.data.endpointUrl

  if (parsed.data.publicKey || parsed.data.secretKey) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
    }
    updates.credentialsEnc = await new AesGcmSecretStore(key).encrypt(
      JSON.stringify({
        publicKey: parsed.data.publicKey ?? "",
        secretKey: parsed.data.secretKey ?? "",
      }),
    )
  }

  const [updated] = await db
    .update(observabilitySinks)
    .set(updates)
    .where(and(eq(observabilitySinks.id, id), eq(observabilitySinks.organizationId, org.id)))
    .returning({ id: observabilitySinks.id, name: observabilitySinks.name })

  if (!updated) return NextResponse.json({ error: "Sink not found" }, { status: 404 })

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "observability_sink.updated",
    targetType: "observability_sink",
    targetId: id,
    metadataJson: { name: updated.name },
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
