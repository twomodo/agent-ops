import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { agentRoles, providers, runtimes } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

const createRoleSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(100),
  runtimeId: z.string().uuid(),
  providerId: z.string().uuid().optional().nullable(),
  modelId: z.string().trim().min(1).max(120),
  fallbackProviderId: z.string().uuid().optional().nullable(),
  fallbackModelId: z.string().trim().optional().nullable(),
  systemPrompt: z.string().trim().min(5),
  triggers: z.array(z.string().trim().min(1)).default([]),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const rows = await db
    .select({
      id: agentRoles.id,
      slug: agentRoles.slug,
      name: agentRoles.name,
      runtimeId: agentRoles.runtimeId,
      providerId: agentRoles.providerId,
      modelId: agentRoles.modelId,
      fallbackModelId: agentRoles.fallbackModelId,
      systemPrompt: agentRoles.systemPrompt,
      triggers: agentRoles.triggersJson,
      enabled: agentRoles.enabled,
      runtimeName: runtimes.name,
      runtimeKind: runtimes.kind,
      providerName: providers.name,
      createdAt: agentRoles.createdAt,
    })
    .from(agentRoles)
    .innerJoin(runtimes, eq(agentRoles.runtimeId, runtimes.id))
    .leftJoin(providers, eq(agentRoles.providerId, providers.id))
    .where(eq(agentRoles.organizationId, org.id))
    .orderBy(desc(agentRoles.createdAt))

  return NextResponse.json({ roles: rows })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createRoleSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid agent role payload", issues: parsed.error.issues },
      { status: 400 },
    )
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [created] = await db
    .insert(agentRoles)
    .values({
      organizationId: org.id,
      slug: parsed.data.slug,
      name: parsed.data.name,
      runtimeId: parsed.data.runtimeId,
      providerId: parsed.data.providerId || null,
      modelId: parsed.data.modelId,
      fallbackProviderId: parsed.data.fallbackProviderId || null,
      fallbackModelId: parsed.data.fallbackModelId || null,
      systemPrompt: parsed.data.systemPrompt,
      triggersJson: parsed.data.triggers,
    })
    .returning()

  return NextResponse.json({ role: created }, { status: 201 })
}
