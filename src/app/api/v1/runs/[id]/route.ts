import { and, asc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import {
  agentRoles,
  projects,
  runEvents,
  runs,
  runtimes,
} from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [run] = await db
    .select({
      id: runs.id,
      projectId: runs.projectId,
      kind: runs.kind,
      workItemRef: runs.workItemRef,
      prRef: runs.prRef,
      externalSessionId: runs.externalSessionId,
      traceUrl: runs.traceUrl,
      workspacePath: runs.workspacePath,
      status: runs.status,
      verdict: runs.verdict,
      errorMessage: runs.errorMessage,
      startedAt: runs.startedAt,
      finishedAt: runs.finishedAt,
      createdAt: runs.createdAt,
      projectSlug: projects.slug,
      repoFullName: projects.repoFullName,
      roleName: agentRoles.name,
      roleSlug: agentRoles.slug,
      modelId: agentRoles.modelId,
      runtimeKind: runtimes.kind,
      runtimeName: runtimes.name,
    })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .innerJoin(agentRoles, eq(runs.agentRoleId, agentRoles.id))
    .innerJoin(runtimes, eq(runs.runtimeId, runtimes.id))
    .where(and(eq(runs.id, id), eq(runs.organizationId, org.id)))
    .limit(1)

  if (!run) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 })
  }

  const events = await db
    .select()
    .from(runEvents)
    .where(eq(runEvents.runId, run.id))
    .orderBy(asc(runEvents.seq))
    .limit(200)

  return NextResponse.json({ run, events })
}
