import { and, asc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { buildChangeRequestUrl, buildWorkItemUrl } from "@/adapters/factory"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import {
  agentRoles,
  projects,
  runEvents,
  runs,
  runtimes,
  vcsConnections,
} from "@/adapters/persistence/postgres/schema"
import type { VcsKind } from "@/core/domain/types"

export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [row] = await db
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
      vcsKind: vcsConnections.kind,
      vcsConfigJson: vcsConnections.configJson,
    })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .innerJoin(agentRoles, eq(runs.agentRoleId, agentRoles.id))
    .innerJoin(runtimes, eq(runs.runtimeId, runtimes.id))
    .where(and(eq(runs.id, id), eq(runs.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 })
  }

  const apiBaseUrl =
    typeof row.vcsConfigJson?.apiBaseUrl === "string" ? row.vcsConfigJson.apiBaseUrl : null
  const vcsKind = row.vcsKind as VcsKind

  const run = {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    workItemRef: row.workItemRef,
    workItemUrl: row.workItemRef
      ? buildWorkItemUrl(vcsKind, row.repoFullName, row.workItemRef, apiBaseUrl)
      : null,
    prRef: row.prRef,
    prUrl: row.prRef
      ? buildChangeRequestUrl(vcsKind, row.repoFullName, row.prRef, apiBaseUrl)
      : null,
    externalSessionId: row.externalSessionId,
    traceUrl: row.traceUrl,
    workspacePath: row.workspacePath,
    status: row.status,
    verdict: row.verdict,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    projectSlug: row.projectSlug,
    repoFullName: row.repoFullName,
    roleName: row.roleName,
    roleSlug: row.roleSlug,
    modelId: row.modelId,
    runtimeKind: row.runtimeKind,
    runtimeName: row.runtimeName,
  }

  const events = await db
    .select()
    .from(runEvents)
    .where(eq(runEvents.runId, run.id))
    .orderBy(asc(runEvents.seq))
    .limit(200)

  return NextResponse.json({ run, events })
}
