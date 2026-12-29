import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { enforceRole } from "@/adapters/auth/rbac"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, projects, vcsConnections } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const patchProjectSchema = z.object({
  enabled: z.boolean().optional(),
  defaultBranch: z.string().trim().min(1).max(100).optional(),
  maxConcurrentJobs: z.coerce.number().int().min(1).max(10).optional(),
  apiBaseUrl: z.string().trim().url().optional(),
  accessToken: z.string().trim().min(1).optional(),
  webhookSecret: z.string().trim().min(1).optional(),
})

export async function PATCH(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "member")
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const { id } = await context.params
  const parsed = patchProjectSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid project update payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()
  const [existing] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
    .limit(1)

  if (!existing) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 })
  }

  const projectUpdates: Partial<typeof projects.$inferInsert> = {}
  if (parsed.data.enabled !== undefined) projectUpdates.enabled = parsed.data.enabled
  if (parsed.data.defaultBranch !== undefined) projectUpdates.defaultBranch = parsed.data.defaultBranch
  if (parsed.data.maxConcurrentJobs !== undefined) {
    projectUpdates.maxConcurrentJobs = parsed.data.maxConcurrentJobs
  }

  if (Object.keys(projectUpdates).length > 0) {
    await db
      .update(projects)
      .set(projectUpdates)
      .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
  }

  if (parsed.data.apiBaseUrl || parsed.data.accessToken || parsed.data.webhookSecret) {
    const vcsUpdates: Partial<typeof vcsConnections.$inferInsert> = {}
    if (parsed.data.apiBaseUrl) {
      vcsUpdates.configJson = { apiBaseUrl: parsed.data.apiBaseUrl }
    }
    if (parsed.data.accessToken || parsed.data.webhookSecret) {
      const key = process.env.ENCRYPTION_KEY
      if (!key || key.length < 16) {
        return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
      }
      const store = new AesGcmSecretStore(key)
      if (parsed.data.accessToken) {
        vcsUpdates.credentialsEnc = await store.encrypt(
          JSON.stringify({ token: parsed.data.accessToken }),
        )
      }
      if (parsed.data.webhookSecret) {
        vcsUpdates.webhookSecretEnc = await store.encrypt(parsed.data.webhookSecret)
      }
    }
    await db
      .update(vcsConnections)
      .set(vcsUpdates)
      .where(and(eq(vcsConnections.id, existing.vcsConnectionId), eq(vcsConnections.organizationId, org.id)))
  }

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "project.updated",
    targetType: "project",
    targetId: id,
    metadataJson: { slug: existing.slug, enabled: parsed.data.enabled ?? existing.enabled },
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

  const [existing] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
    .limit(1)

  if (!existing) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 })
  }

  await db
    .delete(projects)
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))

  await db
    .delete(vcsConnections)
    .where(and(eq(vcsConnections.id, existing.vcsConnectionId), eq(vcsConnections.organizationId, org.id)))
    .catch(() => {})

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: "project.deleted",
    targetType: "project",
    targetId: id,
    metadataJson: { slug: existing.slug, repoFullName: existing.repoFullName },
  })

  return NextResponse.json({ ok: true })
}
