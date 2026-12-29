import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { agentRoles, projects, runs, runtimes } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const rows = await db
    .select({
      id: runs.id,
      kind: runs.kind,
      workItemRef: runs.workItemRef,
      prRef: runs.prRef,
      status: runs.status,
      verdict: runs.verdict,
      traceUrl: runs.traceUrl,
      errorMessage: runs.errorMessage,
      startedAt: runs.startedAt,
      finishedAt: runs.finishedAt,
      createdAt: runs.createdAt,
      projectSlug: projects.slug,
      repoFullName: projects.repoFullName,
      roleName: agentRoles.name,
      roleSlug: agentRoles.slug,
      runtimeKind: runtimes.kind,
    })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .innerJoin(agentRoles, eq(runs.agentRoleId, agentRoles.id))
    .innerJoin(runtimes, eq(runs.runtimeId, runtimes.id))
    .where(eq(runs.organizationId, org.id))
    .orderBy(desc(runs.createdAt))
    .limit(30)

  return NextResponse.json({ runs: rows })
}
