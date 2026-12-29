import { eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { projects, runEvents, runs } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const runRows = await db
    .select({
      id: runs.id,
      projectId: runs.projectId,
      repoFullName: projects.repoFullName,
      status: runs.status,
      verdict: runs.verdict,
      startedAt: runs.startedAt,
      finishedAt: runs.finishedAt,
    })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .where(eq(runs.organizationId, org.id))

  const runIds = runRows.map((r) => r.id)
  const usageRows =
    runIds.length > 0
      ? await db
          .select({ runId: runEvents.runId, payloadJson: runEvents.payloadJson })
          .from(runEvents)
          .where(inArray(runEvents.runId, runIds))
      : []

  let totalInputTokens = 0
  let totalOutputTokens = 0
  for (const ev of usageRows) {
    const p = ev.payloadJson
    if (p && p.type === "usage") {
      if (typeof p.inputTokens === "number") totalInputTokens += p.inputTokens
      if (typeof p.outputTokens === "number") totalOutputTokens += p.outputTokens
    }
  }

  let succeededRuns = 0
  let failedRuns = 0
  let totalDurationMs = 0
  let durationCount = 0
  let reviewApproved = 0
  let reviewChangesRequested = 0

  const byProjectMap = new Map<
    string,
    { repoFullName: string; total: number; succeeded: number; failed: number }
  >()

  for (const r of runRows) {
    if (r.status === "succeeded" || r.status === "salvaged") succeededRuns += 1
    if (r.status === "failed" || r.status === "interrupted") failedRuns += 1
    if (r.verdict === "approved") reviewApproved += 1
    if (r.verdict === "changes_requested") reviewChangesRequested += 1
    if (r.startedAt && r.finishedAt) {
      totalDurationMs += Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime())
      durationCount += 1
    }

    const bucket = byProjectMap.get(r.projectId) ?? {
      repoFullName: r.repoFullName,
      total: 0,
      succeeded: 0,
      failed: 0,
    }
    bucket.total += 1
    if (r.status === "succeeded" || r.status === "salvaged") bucket.succeeded += 1
    if (r.status === "failed" || r.status === "interrupted") bucket.failed += 1
    byProjectMap.set(r.projectId, bucket)
  }

  const totalRuns = runRows.length
  const completed = succeededRuns + failedRuns
  const successRatePct = completed > 0 ? Math.round((succeededRuns / completed) * 100) : 0
  const avgDurationSeconds =
    durationCount > 0 ? Math.round(totalDurationMs / durationCount / 1000) : 0

  return NextResponse.json({
    metrics: {
      totalRuns,
      succeededRuns,
      failedRuns,
      successRatePct,
      avgDurationSeconds,
      totalInputTokens,
      totalOutputTokens,
      reviewApproved,
      reviewChangesRequested,
      byProject: [...byProjectMap.values()],
    },
  })
}
