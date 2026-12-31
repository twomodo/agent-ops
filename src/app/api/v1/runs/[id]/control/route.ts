import { and, desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { enforceRole } from "@/adapters/auth/rbac"
import { PostgresNotifyEventBus } from "@/adapters/events/postgres-notify"
import { createRuntimeAdapter, decryptJsonCredentials } from "@/adapters/factory"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb, getPool } from "@/adapters/persistence/postgres/client"
import { auditLogs, runEvents, runs, runtimes } from "@/adapters/persistence/postgres/schema"
import { PostgresQueueAdapter } from "@/adapters/queue/postgres-queue"
import type { RuntimeKind } from "@/core/domain/types"

export const dynamic = "force-dynamic"

const controlSchema = z.object({
  action: z.enum(["interrupt", "wrap_up", "steer", "retry", "salvage"]),
  message: z.string().trim().optional(),
})

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const guard = await enforceRole(request.headers, "member")
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const { id } = await context.params
  const parsed = controlSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid control payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [row] = await db
    .select({ run: runs, runtime: runtimes })
    .from(runs)
    .innerJoin(runtimes, eq(runs.runtimeId, runtimes.id))
    .where(and(eq(runs.id, id), eq(runs.organizationId, org.id)))
    .limit(1)

  if (!row) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 })
  }

  const { action, message } = parsed.data

  if (action === "retry") {
    const queue = new PostgresQueueAdapter(getPool())
    const enqueued = await queue.enqueue({
      organizationId: org.id,
      projectId: row.run.projectId,
      kind: "dispatch_pass",
      dedupeKey: `retry_run:${row.run.id}:${Date.now()}`,
      payload: { source: "retry_ui", previousRunId: row.run.id },
    })

    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "run.retry",
      targetType: "run",
      targetId: row.run.id,
      metadataJson: { newJobId: enqueued.id },
    })

    return NextResponse.json({ ok: true, jobId: enqueued.id })
  }

  if (action === "salvage") {
    const queue = new PostgresQueueAdapter(getPool())
    const enqueued = await queue.enqueue({
      organizationId: org.id,
      projectId: row.run.projectId,
      kind: "salvage_run",
      dedupeKey: `salvage_run:${row.run.id}:${Date.now()}`,
      payload: { source: "salvage_ui", runId: row.run.id },
    })

    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "run.salvage",
      targetType: "run",
      targetId: row.run.id,
      metadataJson: { newJobId: enqueued.id },
    })

    return NextResponse.json({ ok: true, jobId: enqueued.id })
  }

  const rtCreds = await decryptJsonCredentials(row.runtime.credentialsEnc)
  const runtimeKind = row.runtime.kind as RuntimeKind
  const runtime = createRuntimeAdapter(runtimeKind)
  const rtConfig = {
    id: row.runtime.id,
    kind: runtimeKind,
    endpointUrl: row.runtime.endpointUrl,
    credentials: rtCreds,
  }

  const isActiveRun =
    row.run.status === "running" || row.run.status === "wrapping_up" || row.run.status === "queued"

  if (action === "steer" && message) {
    const [lastEv] = await db
      .select({ seq: runEvents.seq })
      .from(runEvents)
      .where(eq(runEvents.runId, row.run.id))
      .orderBy(desc(runEvents.seq))
      .limit(1)
    const nextSeq = (lastEv?.seq ?? 0) + 1

    await db.insert(runEvents).values({
      runId: row.run.id,
      seq: nextSeq,
      type: "message",
      payloadJson: {
        type: "message",
        role: "user",
        text: message,
        at: new Date().toISOString(),
      },
    })

    if (isActiveRun && row.run.externalSessionId) {
      await runtime
        .sendMessage(rtConfig, row.run.externalSessionId, message, row.run.workspacePath ?? undefined)
        .catch(() => {})
    } else if (!isActiveRun) {
      const queue = new PostgresQueueAdapter(getPool())
      await queue.enqueue({
        organizationId: org.id,
        projectId: row.run.projectId,
        kind: "follow_up_run",
        dedupeKey: `follow_up:${row.run.id}:${Date.now()}`,
        payload: { source: "chat_follow_up", runId: row.run.id, message },
      })
      await db
        .update(runs)
        .set({ status: "running", errorMessage: null, finishedAt: null })
        .where(eq(runs.id, row.run.id))
    }
  } else if (row.run.externalSessionId) {
    if (action === "interrupt") {
      await runtime
        .interrupt(rtConfig, row.run.externalSessionId, row.run.workspacePath ?? undefined)
        .catch(() => {})
      await db
        .update(runs)
        .set({ status: "interrupted", finishedAt: new Date() })
        .where(eq(runs.id, row.run.id))
    } else if (action === "wrap_up") {
      await runtime
        .sendMessage(
          rtConfig,
          row.run.externalSessionId,
          "Operator requested immediate wrap-up. Summarize your progress and finish cleanly.",
          row.run.workspacePath ?? undefined,
        )
        .catch(() => {})
      await db.update(runs).set({ status: "wrapping_up" }).where(eq(runs.id, row.run.id))
    }
  } else if (action === "interrupt") {
    await db
      .update(runs)
      .set({ status: "interrupted", finishedAt: new Date() })
      .where(eq(runs.id, row.run.id))
  }

  await db.insert(auditLogs).values({
    organizationId: org.id,
    action: `run.${action}`,
    targetType: "run",
    targetId: row.run.id,
    metadataJson: { message: message ?? null },
  })

  if (process.env.DATABASE_URL) {
    const bus = new PostgresNotifyEventBus(getPool(), process.env.DATABASE_URL)
    await bus
      .publish("agentops_events", {
        type: `run_${action}`,
        organizationId: org.id,
        runId: row.run.id,
        at: new Date().toISOString(),
      })
      .catch(() => {})
  }

  return NextResponse.json({ ok: true })
}
