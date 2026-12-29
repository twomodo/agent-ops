import { hostname } from "node:os"
import { and, desc, eq } from "drizzle-orm"
import { PostgresNotifyEventBus } from "../adapters/events/postgres-notify"
import {
  createObservabilityAdapter,
  createRuntimeAdapter,
  createVcsAdapter,
  decryptJsonCredentials,
} from "../adapters/factory"
import { checkDatabaseHealth, closeDb, getDb, getPool } from "../adapters/persistence/postgres/client"
import {
  agentRoles,
  observabilitySinks,
  projects,
  runEvents,
  runs,
  runtimes,
  vcsConnections,
} from "../adapters/persistence/postgres/schema"
import { PostgresQueueAdapter } from "../adapters/queue/postgres-queue"
import type {
  AgentRole,
  ObservabilityKind,
  Project,
  RuntimeKind,
  VcsKind,
} from "../core/domain/types"
import type { QueuedJob } from "../core/ports"
import { planDispatchPass } from "../core/use-cases/dispatch-pass"
import { executeAgentRun } from "../core/use-cases/execute-run"

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5_000)
const LEASE_SECONDS = Number(process.env.WORKER_LEASE_SECONDS ?? 300)
const WORKER_ID = process.env.WORKER_ID ?? `${hostname()}-${process.pid}`
const WORK_DIR = process.env.WORK_DIR ?? "/work"

function log(message: string): void {
  console.log(`${new Date().toISOString()} [worker:${WORKER_ID}] ${message}`)
}

let running = true

async function publishEvent(payload: Record<string, unknown>): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) return
  const bus = new PostgresNotifyEventBus(getPool(), databaseUrl)
  await bus.publish("agentops_events", payload).catch(() => {})
}

async function processDispatchPass(job: QueuedJob): Promise<void> {
  const db = getDb()
  const [projRow] = await db
    .select({ project: projects, vcs: vcsConnections })
    .from(projects)
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .where(
      and(eq(projects.id, job.projectId), eq(projects.organizationId, job.organizationId)),
    )
    .limit(1)

  if (!projRow || !projRow.project.enabled) {
    log(`project ${job.projectId} missing or disabled; skipping`)
    return
  }

  const vcsCreds = await decryptJsonCredentials(projRow.vcs.credentialsEnc)
  const vcsToken = vcsCreds.token ?? ""
  if (!vcsToken) {
    log(`project ${projRow.project.slug} has no VCS access token; pass complete (idle)`)
    return
  }

  const apiBaseUrl =
    typeof projRow.vcs.configJson?.apiBaseUrl === "string"
      ? projRow.vcs.configJson.apiBaseUrl
      : undefined
  const vcs = createVcsAdapter(projRow.vcs.kind as VcsKind, vcsToken, apiBaseUrl)

  const roleRows = await db
    .select({ role: agentRoles, runtime: runtimes })
    .from(agentRoles)
    .innerJoin(runtimes, eq(agentRoles.runtimeId, runtimes.id))
    .where(and(eq(agentRoles.organizationId, job.organizationId), eq(agentRoles.enabled, true)))

  const domainProject: Project = {
    id: projRow.project.id,
    organizationId: projRow.project.organizationId,
    vcsConnectionId: projRow.project.vcsConnectionId,
    slug: projRow.project.slug,
    repoFullName: projRow.project.repoFullName,
    defaultBranch: projRow.project.defaultBranch,
    maxConcurrentJobs: projRow.project.maxConcurrentJobs,
    maxReviewRounds: projRow.project.maxReviewRounds,
    timeoutMinutes: projRow.project.timeoutMinutes,
    enabled: projRow.project.enabled,
  }

  const domainRoles: AgentRole[] = roleRows.map(({ role }) => ({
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
          target: { providerId: role.fallbackProviderId ?? "native", modelId: role.fallbackModelId },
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

  const planned = await planDispatchPass({
    project: domainProject,
    roles: domainRoles,
    vcs,
    activeRunCount: activeRuns.length,
  })

  if (planned.length === 0) {
    log(`no runnable items for ${domainProject.repoFullName}`)
    return
  }

  const [sinkRow] = await db
    .select()
    .from(observabilitySinks)
    .where(
      and(
        eq(observabilitySinks.organizationId, job.organizationId),
        eq(observabilitySinks.enabled, true),
      ),
    )
    .orderBy(desc(observabilitySinks.createdAt))
    .limit(1)

  const sinkCreds = sinkRow ? await decryptJsonCredentials(sinkRow.credentialsEnc) : {}
  const observability = createObservabilityAdapter(
    sinkRow
      ? {
          id: sinkRow.id,
          kind: sinkRow.kind as ObservabilityKind,
          endpointUrl: sinkRow.endpointUrl,
          credentials: sinkCreds,
        }
      : null,
  )

  for (const plan of planned) {
    const rtMatch = roleRows.find((r) => r.role.id === plan.role.id)
    if (!rtMatch) continue

    const rtCreds = await decryptJsonCredentials(rtMatch.runtime.credentialsEnc)
    const runtimeKind = rtMatch.runtime.kind as RuntimeKind
    const runtime = createRuntimeAdapter(runtimeKind)

    const [createdRun] = await db
      .insert(runs)
      .values({
        organizationId: domainProject.organizationId,
        projectId: domainProject.id,
        agentRoleId: plan.role.id,
        runtimeId: rtMatch.runtime.id,
        kind: plan.kind,
        workItemRef: plan.targetRef,
        workspacePath: `${WORK_DIR}/${domainProject.slug}/${plan.targetType}-${plan.targetRef}`,
        status: "running",
        startedAt: new Date(),
      })
      .returning()

    if (!createdRun) continue

    await publishEvent({
      type: "run_started",
      organizationId: domainProject.organizationId,
      projectId: domainProject.id,
      projectSlug: domainProject.slug,
      repoFullName: domainProject.repoFullName,
      runId: createdRun.id,
      workItemRef: plan.targetRef,
      at: new Date().toISOString(),
    })

    if (plan.targetType === "issue") {
      await vcs
        .setLabels(
          domainProject,
          { type: "issue", ref: plan.targetRef },
          ["status:in-progress"],
          ["status:ready"],
        )
        .catch(() => {})
    }

    let seq = 0
    const result = await executeAgentRun({
      runId: createdRun.id,
      project: domainProject,
      role: plan.role,
      runtime,
      runtimeConfig: {
        id: rtMatch.runtime.id,
        kind: runtimeKind,
        endpointUrl: rtMatch.runtime.endpointUrl,
        credentials: rtCreds,
      },
      observability,
      model: { providerId: runtimeKind, modelId: plan.role.modelId },
      workspacePath: createdRun.workspacePath ?? WORK_DIR,
      title: plan.title,
      prompt: plan.prompt,
      workItemRef: plan.targetRef,
      timeoutMs: domainProject.timeoutMinutes * 60_000,
      onObservabilityError: (err) => {
        const msg = err instanceof Error ? err.message : String(err)
        log(`observability warning for run ${createdRun.id}: ${msg}`)
      },
      onSessionStarted: async (sessionId, traceUrl) => {
        await db
          .update(runs)
          .set({ externalSessionId: sessionId, traceUrl: traceUrl ?? null })
          .where(eq(runs.id, createdRun.id))
      },
      onEvent: async (ev) => {
        seq += 1
        await db.insert(runEvents).values({
          runId: createdRun.id,
          seq,
          type: ev.type,
          payloadJson: ev as unknown as Record<string, unknown>,
        })
        await publishEvent({
          type: "run_event",
          organizationId: domainProject.organizationId,
          projectId: domainProject.id,
          projectSlug: domainProject.slug,
          repoFullName: domainProject.repoFullName,
          runId: createdRun.id,
          event: ev,
          at: ev.at,
        })
      },
    })

    await db
      .update(runs)
      .set({
        status: result.status,
        traceUrl: result.traceUrl ?? null,
        errorMessage: result.error ?? null,
        finishedAt: new Date(),
      })
      .where(eq(runs.id, createdRun.id))

    if (result.status === "succeeded" && result.finalMessage) {
      await vcs
        .postComment(
          domainProject,
          { type: plan.targetType, ref: plan.targetRef },
          `<!-- agent-ops run=${createdRun.id} -->\n${result.finalMessage}`,
        )
        .catch(() => {})
    } else if (result.status === "failed" && plan.targetType === "issue") {
      await vcs
        .setLabels(
          domainProject,
          { type: "issue", ref: plan.targetRef },
          ["status:blocked"],
          ["status:in-progress"],
        )
        .catch(() => {})
    }

    await publishEvent({
      type: "run_finished",
      organizationId: domainProject.organizationId,
      projectId: domainProject.id,
      projectSlug: domainProject.slug,
      repoFullName: domainProject.repoFullName,
      runId: createdRun.id,
      status: result.status,
      at: new Date().toISOString(),
    })
  }
}

async function tick(): Promise<void> {
  const health = await checkDatabaseHealth()
  if (!health.ok) {
    log(`waiting for PostgreSQL (${health.error ?? "unavailable"})`)
    return
  }

  const pool = getPool()
  const queue = new PostgresQueueAdapter(pool)
  const job = await queue.claimNext(WORKER_ID, LEASE_SECONDS)
  if (!job) return

  log(`claimed job ${job.id} (${job.kind}) for project ${job.projectId}`)
  try {
    await publishEvent({
      type: "job_claimed",
      jobId: job.id,
      organizationId: job.organizationId,
      projectId: job.projectId,
      kind: job.kind,
      workerId: WORKER_ID,
      at: new Date().toISOString(),
    })

    await processDispatchPass(job)

    await queue.complete(job.id)
    log(`completed job ${job.id}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log(`failed job ${job.id}: ${message}`)
    await queue.fail(job.id, message, job.attempts < 3 ? 30 * job.attempts : undefined)
  }
}

async function main(): Promise<void> {
  log("starting AgentOps worker")

  const shutdown = async (signal: string) => {
    log(`received ${signal}, shutting down`)
    running = false
    await closeDb()
    process.exit(0)
  }

  process.on("SIGINT", () => void shutdown("SIGINT"))
  process.on("SIGTERM", () => void shutdown("SIGTERM"))

  while (running) {
    await tick()
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

void main()
