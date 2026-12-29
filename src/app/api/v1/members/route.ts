import { and, asc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { enforceRole } from "@/adapters/auth/rbac"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, memberships, users } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

const patchSchema = z.object({
  membershipId: z.string().uuid(),
  role: z.enum(["owner", "admin", "member", "viewer"]),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const rows = await db
    .select({
      membershipId: memberships.id,
      userId: users.id,
      email: users.email,
      name: users.name,
      locale: users.locale,
      role: memberships.role,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(eq(memberships.organizationId, org.id))
    .orderBy(asc(memberships.createdAt))

  return NextResponse.json({ members: rows })
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "admin")
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid member role payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [updated] = await db
    .update(memberships)
    .set({ role: parsed.data.role })
    .where(
      and(eq(memberships.id, parsed.data.membershipId), eq(memberships.organizationId, org.id)),
    )
    .returning({ id: memberships.id, userId: memberships.userId, role: memberships.role })

  if (!updated) {
    return NextResponse.json({ error: "Membership not found" }, { status: 404 })
  }

  await db.insert(auditLogs).values({
    organizationId: org.id,
    actorUserId: guard.session?.userId ?? null,
    action: "membership.role_updated",
    targetType: "membership",
    targetId: updated.id,
    metadataJson: { userId: updated.userId, role: updated.role },
  })

  return NextResponse.json({ ok: true, member: updated })
}
