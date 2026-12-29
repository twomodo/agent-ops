import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { createVcsAdapter, decryptJsonCredentials } from "@/adapters/factory"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import {
  agentRoles,
  projects,
  runs,
  vcsConnections,
} from "@/adapters/persistence/postgres/schema"
import type { AgentRole, Project, VcsKind } from "@/core/domain/types"
import { previewDispatchPass } from "@/core/use-cases/dispatch-pass"

export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [row] = await db
    .select({ project: projects, vcs: vcsConnections })
    .from(projects)
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 })
  }

  const creds = await decryptJsonCredentials(row.vcs.credentialsEnc)
  const token = creds.token ?? ""
  if (!token) {
    return NextResponse.json(
      { error: "Project has no VCS access token configured" },
      { status: 400 },
    )
  }

  const apiBaseUrl =
    typeof row.vcs.configJson?.apiBaseUrl === "string" ? row.vcs.configJson.apiBaseUrl : undefined
  const vcs = createVcsAdapter(row.vcs.kind as VcsKind, token, apiBaseUrl)

  const roleRows = await db
    .select()
    .from(agentRoles)
    .where(and(eq(agentRoles.organizationId, org.id), eq(agentRoles.enabled, true)))

  const domainProject: Project = {
    id: row.project.id,
    organizationId: row.project.organizationId,
    vcsConnectionId: row.project.vcsConnectionId,
    slug: row.project.slug,
    repoFullName: row.project.repoFullName,
    defaultBranch: row.project.defaultBranch,
    maxConcurrentJobs: row.project.maxConcurrentJobs,
    maxReviewRounds: row.project.maxReviewRounds,
    timeoutMinutes: row.project.timeoutMinutes,
    enabled: row.project.enabled,
  }

  const domainRoles: AgentRole[] = roleRows.map((role) => ({
    id: role.id,
    organizationId: role.organizationId,
    projectId: role.projectId,
    slug: role.slug,
    name: role.name,
    runtimeId: role.runtimeId,
    providerId: role.providerId,
    modelId: role.modelId,
    fallbackPolicy: role.fallbackModelId
      ? {
          mode: "fallback",
          target: {
            providerId: role.fallbackProviderId ?? "native",
            modelId: role.fallbackModelId,
          },
        }
      : { mode: "fail_fast" },
    systemPrompt: role.systemPrompt,
    permissions: role.permissionsJson ?? [],
    triggers: role.triggersJson ?? [],
    enabled: role.enabled,
  }))

  const activeRuns = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.projectId, domainProject.id), eq(runs.status, "running")))

  const pastReviews = await db
    .select({ workItemRef: runs.workItemRef })
    .from(runs)
    .where(and(eq(runs.projectId, domainProject.id), eq(runs.kind, "review")))

  const reviewRoundsByPr = new Map<string, number>()
  for (const r of pastReviews) {
    if (!r.workItemRef) continue
    reviewRoundsByPr.set(r.workItemRef, (reviewRoundsByPr.get(r.workItemRef) ?? 0) + 1)
  }

  try {
    const preview = await previewDispatchPass({
      project: domainProject,
      roles: domainRoles,
      vcs,
      activeRunCount: activeRuns.length,
      reviewRoundsByPr,
    })

    return NextResponse.json({
      openIssuesCount: preview.openIssuesCount,
      openPrsCount: preview.openPrsCount,
      planned: preview.planned.map((p) => ({
        kind: p.kind,
        targetType: p.targetType,
        targetRef: p.targetRef,
        title: p.title,
        roleSlug: p.role.slug,
        roleName: p.role.name,
      })),
      blocked: preview.blocked,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to preview project queue" },
      { status: 502 },
    )
  }
}
