import { hostname } from "node:os"
import { and, desc, eq } from "drizzle-orm"
import { PostgresNotifyEventBus } from "../adapters/events/postgres-notify"
import {
  buildRepoCloneUrl,
  createCompositeObservabilityAdapter,
  createRuntimeAdapter,
  createVcsAdapter,
  createWorkspaceAdapter,
  decryptJsonCredentials,
} from "../adapters/factory"
import { checkDatabaseHealth, closeDb, getDb, getPool } from "../adapters/persistence/postgres/client"
import {
  agentRoles,
  observabilitySinks,
  projects,
  providers,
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
  ProviderKind,
  RuntimeKind,
  VcsKind,
} from "../core/domain/types"
import type { QueuedJob, ResolvedProvider } from "../core/ports"
import { parseReviewVerdict, planDispatchPass } from "../core/use-cases/dispatch-pass"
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

  const pastReviews = await db
    .select({ workItemRef: runs.workItemRef })
    .from(runs)
    .where(and(eq(runs.projectId, domainProject.id), eq(runs.kind, "review")))

  const reviewRoundsByPr = new Map<string, number>()
  for (const r of pastReviews) {
    if (!r.workItemRef) continue
    reviewRoundsByPr.set(r.workItemRef, (reviewRoundsByPr.get(r.workItemRef) ?? 0) + 1)
  }

  const planned = await planDispatchPass({
    project: domainProject,
    roles: domainRoles,
    vcs,
    activeRunCount: activeRuns.length,
    reviewRoundsByPr,
  })

  if (planned.length === 0) {
    log(`no runnable items for ${domainProject.repoFullName}`)
    return
  }

  const sinkRows = await db
    .select()
    .from(observabilitySinks)
    .where(
      and(
        eq(observabilitySinks.organizationId, job.organizationId),
        eq(observabilitySinks.enabled, true),
      ),
    )
    .orderBy(desc(observabilitySinks.createdAt))

  const sinkConfigs = await Promise.all(
    sinkRows.map(async (sinkRow) => ({
      id: sinkRow.id,
      kind: sinkRow.kind as ObservabilityKind,
      endpointUrl: sinkRow.endpointUrl,
      credentials: await decryptJsonCredentials(sinkRow.credentialsEnc),
    })),
  )
  const observability = createCompositeObservabilityAdapter(sinkConfigs)

  for (const plan of planned) {
    const rtMatch = roleRows.find((r) => r.role.id === plan.role.id)
    if (!rtMatch) continue

    const rtCreds = await decryptJsonCredentials(rtMatch.runtime.credentialsEnc)
    const runtimeKind = rtMatch.runtime.kind as RuntimeKind
    const runtime = createRuntimeAdapter(runtimeKind)

    let resolvedProvider: ResolvedProvider | undefined
    if (plan.role.providerId) {
      const [provRow] = await db
        .select()
        .from(providers)
        .where(
          and(
            eq(providers.id, plan.role.providerId),
            eq(providers.organizationId, domainProject.organizationId),
          ),
        )
        .limit(1)
      if (provRow) {
        const provCreds = await decryptJsonCredentials(provRow.credentialsEnc)
        resolvedProvider = {
          id: provRow.id,
          kind: provRow.kind as ProviderKind,
          baseUrl: provRow.baseUrl,
          apiKey: provCreds.apiKey ?? provCreds.token ?? provCreds.secret,
        }
      }
    }

    const shouldPrepareWorkspace =
      (plan.kind === "implement" || plan.kind === "fix") && plan.role.slug !== "planner"
    const branchName =
      plan.kind === "fix" && plan.headBranch
        ? plan.headBranch
        : `agent/${plan.role.slug}/${plan.targetType}-${plan.targetRef}`.replace(
            /[^a-zA-Z0-9/_-]/g,
            "-",
          )
    let workspacePath = `${WORK_DIR}/${domainProject.slug}/${plan.targetType}-${plan.targetRef}`
    const workspace = createWorkspaceAdapter(WORK_DIR)

    if (shouldPrepareWorkspace) {
      const repoUrl = buildRepoCloneUrl(
        projRow.vcs.kind as VcsKind,
        domainProject.repoFullName,
        apiBaseUrl,
      )
      const prepared = await workspace.prepareClone({
        projectSlug: domainProject.slug,
        repoUrl,
        workKey: `${plan.targetType}-${plan.targetRef}`,
        baseBranch: plan.kind === "fix" && plan.headBranch ? plan.headBranch : domainProject.defaultBranch,
        branch: branchName,
        authToken: vcsToken,
      })
      workspacePath = prepared.path
    }

    const [createdRun] = await db
      .insert(runs)
      .values({
        organizationId: domainProject.organizationId,
        projectId: domainProject.id,
        agentRoleId: plan.role.id,
        runtimeId: rtMatch.runtime.id,
        kind: plan.kind,
        workItemRef: plan.targetRef,
        workspacePath,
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
        endpointUrl:
          runtimeKind === "native" && resolvedProvider?.baseUrl
            ? resolvedProvider.baseUrl
            : rtMatch.runtime.endpointUrl,
        credentials:
          runtimeKind === "native" && resolvedProvider?.apiKey
            ? { ...rtCreds, apiKey: resolvedProvider.apiKey }
            : rtCreds,
      },
      observability,
      provider: resolvedProvider,
      model: resolvedProvider
        ? { providerId: resolvedProvider.kind, modelId: plan.role.modelId }
        : runtimeKind === "opencode" && plan.role.modelId.includes("/")
          ? {
              providerId: plan.role.modelId.slice(0, plan.role.modelId.indexOf("/")),
              modelId: plan.role.modelId.slice(plan.role.modelId.indexOf("/") + 1),
            }
          : { providerId: runtimeKind, modelId: plan.role.modelId },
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

    let createdPrRef: string | null = plan.targetType === "pull_request" ? plan.targetRef : null
    if (result.status === "succeeded" && shouldPrepareWorkspace) {
      const changed = await workspace.hasChanges(workspacePath).catch(() => false)
      if (changed) {
        await workspace.commitAndPush({
          workspacePath,
          branch: branchName,
          message:
            plan.kind === "fix"
              ? `fix: address review feedback for #${plan.targetRef}`
              : `${plan.title}\n\nCloses #${plan.targetRef}`,
          defaultBranch: domainProject.defaultBranch,
          authToken: vcsToken,
        })
        if (plan.kind === "implement") {
          const cr = await vcs.createChangeRequest(domainProject, {
            title: plan.title,
            body: `${result.finalMessage || "Automated implementation by AgentOps."}\n\nCloses #${plan.targetRef}`,
            headBranch: branchName,
            baseBranch: domainProject.defaultBranch,
          })
          createdPrRef = cr.ref
          log(`opened change request #${cr.ref} for run ${createdRun.id}`)
        } else if (plan.kind === "fix") {
          await vcs
            .setLabels(
              domainProject,
              { type: "pull_request", ref: plan.targetRef },
              [],
              ["review:changes"],
            )
            .catch(() => {})
        }
      }
    }

    const reviewVerdict =
      result.status === "succeeded" && plan.kind === "review"
        ? parseReviewVerdict(result.finalMessage)
        : null

    if (result.status === "succeeded" && plan.kind === "review") {
      await observability
        .recordScore(
          {
            traceId: `run-${createdRun.id}`,
            runId: createdRun.id,
            organizationId: domainProject.organizationId,
            projectSlug: domainProject.slug,
            agentRole: plan.role.slug,
            runtimeKind,
            workItemRef: plan.targetRef,
          },
          {
            name: "review_verdict",
            value: reviewVerdict === "approved" ? 1 : 0,
            comment: reviewVerdict ?? "inconclusive",
          },
        )
        .catch((err) => {
          log(`observability score warning for run ${createdRun.id}: ${err instanceof Error ? err.message : String(err)}`)
        })

      if (reviewVerdict === "changes_requested") {
        const nextRound = (reviewRoundsByPr.get(plan.targetRef) ?? 0) + 1
        const addLabel =
          nextRound >= domainProject.maxReviewRounds ? "needs-owner" : "review:changes"
        await vcs
          .setLabels(domainProject, { type: "pull_request", ref: plan.targetRef }, [addLabel], [])
          .catch(() => {})
      }
    }

    await db
      .update(runs)
      .set({
        status: result.status,
        prRef: createdPrRef,
        verdict: reviewVerdict,
        traceUrl: result.traceUrl ?? null,
        errorMessage: result.error ?? null,
        finishedAt: new Date(),
      })
      .where(eq(runs.id, createdRun.id))

    if (result.status === "succeeded" && (result.finalMessage || createdPrRef)) {
      const prNote = createdPrRef ? `\n\nOpened change request: #${createdPrRef}` : ""
      await vcs
        .postComment(
          domainProject,
          { type: plan.targetType, ref: plan.targetRef },
          `<!-- agent-ops run=${createdRun.id} -->\n${result.finalMessage}${prNote}`,
        )
        .catch(() => {})

      if (!shouldPrepareWorkspace && plan.targetType === "issue") {
        await vcs
          .setLabels(
            domainProject,
            { type: "issue", ref: plan.targetRef },
            ["needs-owner"],
            ["status:in-progress"],
          )
          .catch(() => {})
      }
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

async function processSalvageRun(job: QueuedJob): Promise<void> {
  const runId = typeof job.payload.runId === "string" ? job.payload.runId : null
  if (!runId) return

  const db = getDb()
  const [row] = await db
    .select({ run: runs, project: projects, vcs: vcsConnections, role: agentRoles })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .innerJoin(agentRoles, eq(runs.agentRoleId, agentRoles.id))
    .where(and(eq(runs.id, runId), eq(runs.organizationId, job.organizationId)))
    .limit(1)

  if (!row || !row.run.workspacePath || !row.run.workItemRef) {
    log(`salvage skipped for run ${runId}: missing workspace or work item reference`)
    return
  }

  const vcsCreds = await decryptJsonCredentials(row.vcs.credentialsEnc)
  const vcsToken = vcsCreds.token ?? ""
  if (!vcsToken) {
    log(`salvage skipped for run ${runId}: missing VCS access token`)
    return
  }

  const workspace = createWorkspaceAdapter(WORK_DIR)
  const changed = await workspace.hasChanges(row.run.workspacePath)
  if (!changed) {
    log(`salvage skipped for run ${runId}: no workspace changes found`)
    return
  }

  const apiBaseUrl =
    typeof row.vcs.configJson?.apiBaseUrl === "string" ? row.vcs.configJson.apiBaseUrl : undefined
  const vcs = createVcsAdapter(row.vcs.kind as VcsKind, vcsToken, apiBaseUrl)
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

  const branchName = `agent/${row.role.slug}/issue-${row.run.workItemRef}`.replace(
    /[^a-zA-Z0-9/_-]/g,
    "-",
  )
  await workspace.commitAndPush({
    workspacePath: row.run.workspacePath,
    branch: branchName,
    message: `Salvage work for #${row.run.workItemRef}\n\nCloses #${row.run.workItemRef}`,
    defaultBranch: domainProject.defaultBranch,
    authToken: vcsToken,
  })

  const cr = await vcs.createChangeRequest(domainProject, {
    title: `Salvage #${row.run.workItemRef}`,
    body: `Salvaged from AgentOps run \`${row.run.id}\`.\n\nCloses #${row.run.workItemRef}`,
    headBranch: branchName,
    baseBranch: domainProject.defaultBranch,
  })

  await db
    .update(runs)
    .set({ status: "salvaged", prRef: cr.ref, finishedAt: new Date() })
    .where(eq(runs.id, row.run.id))

  await publishEvent({
    type: "run_salvaged",
    organizationId: domainProject.organizationId,
    projectId: domainProject.id,
    projectSlug: domainProject.slug,
    repoFullName: domainProject.repoFullName,
    runId: row.run.id,
    prRef: cr.ref,
    at: new Date().toISOString(),
  })
  log(`salvaged run ${row.run.id} -> change request #${cr.ref}`)
}

async function processFollowUpRun(job: QueuedJob): Promise<void> {
  const runId = typeof job.payload.runId === "string" ? job.payload.runId : null
  const userMessage = typeof job.payload.message === "string" ? job.payload.message.trim() : ""
  if (!runId || !userMessage) return

  const db = getDb()
  const [row] = await db
    .select({
      run: runs,
      project: projects,
      vcs: vcsConnections,
      role: agentRoles,
      runtime: runtimes,
    })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .innerJoin(agentRoles, eq(runs.agentRoleId, agentRoles.id))
    .innerJoin(runtimes, eq(runs.runtimeId, runtimes.id))
    .where(and(eq(runs.id, runId), eq(runs.organizationId, job.organizationId)))
    .limit(1)

  if (!row) return

  const rtCreds = await decryptJsonCredentials(row.runtime.credentialsEnc)
  const runtimeKind = row.runtime.kind as RuntimeKind
  const runtime = createRuntimeAdapter(runtimeKind)

  let resolvedProvider: ResolvedProvider | undefined
  if (row.role.providerId) {
    const [provRow] = await db
      .select()
      .from(providers)
      .where(
        and(
          eq(providers.id, row.role.providerId),
          eq(providers.organizationId, row.project.organizationId),
        ),
      )
      .limit(1)
    if (provRow) {
      const provCreds = await decryptJsonCredentials(provRow.credentialsEnc)
      resolvedProvider = {
        id: provRow.id,
        kind: provRow.kind as ProviderKind,
        baseUrl: provRow.baseUrl,
        apiKey: provCreds.apiKey ?? provCreds.token ?? provCreds.secret,
      }
    }
  }

  const existingEvents = await db
    .select()
    .from(runEvents)
    .where(eq(runEvents.runId, row.run.id))
    .orderBy(desc(runEvents.seq))
    .limit(30)

  let seq = existingEvents[0]?.seq ?? 0

  const historySummary = [...existingEvents]
    .reverse()
    .filter((ev) => ev.type === "message" && typeof ev.payloadJson.text === "string")
    .slice(-8)
    .map((ev) => {
      const r = typeof ev.payloadJson.role === "string" ? ev.payloadJson.role : "system"
      return `[${r}]: ${String(ev.payloadJson.text).slice(0, 1500)}`
    })
    .join("\n\n")

  const runtimeConfig = {
    id: row.runtime.id,
    kind: runtimeKind,
    endpointUrl:
      runtimeKind === "native" && resolvedProvider?.baseUrl
        ? resolvedProvider.baseUrl
        : row.runtime.endpointUrl,
    credentials:
      runtimeKind === "native" && resolvedProvider?.apiKey
        ? { ...rtCreds, apiKey: resolvedProvider.apiKey }
        : rtCreds,
  }

  const domainRole: AgentRole = {
    id: row.role.id,
    organizationId: row.role.organizationId,
    projectId: row.role.projectId,
    slug: row.role.slug,
    name: row.role.name,
    runtimeId: row.role.runtimeId,
    providerId: row.role.providerId,
    modelId: row.role.modelId,
    fallbackPolicy: row.role.fallbackModelId
      ? {
          mode: "fallback",
          target: { providerId: row.role.fallbackProviderId ?? "native", modelId: row.role.fallbackModelId },
        }
      : { mode: "fail_fast" },
    systemPrompt: row.role.systemPrompt,
    permissions: row.role.permissionsJson ?? [],
    triggers: row.role.triggersJson ?? [],
    enabled: row.role.enabled,
  }

  const model = resolvedProvider
    ? { providerId: resolvedProvider.kind, modelId: row.role.modelId }
    : runtimeKind === "opencode" && row.role.modelId.includes("/")
      ? {
          providerId: row.role.modelId.slice(0, row.role.modelId.indexOf("/")),
          modelId: row.role.modelId.slice(row.role.modelId.indexOf("/") + 1),
        }
      : { providerId: runtimeKind, modelId: row.role.modelId }

  const workspacePath = row.run.workspacePath ?? WORK_DIR
  const timeoutMs = row.project.timeoutMinutes * 60_000

  try {
    const started = await runtime.startSession({
      runtimeConfig,
      role: domainRole,
      model,
      provider: resolvedProvider,
      workspacePath,
      title: `Follow-up on run ${row.run.id}`,
      prompt: historySummary
        ? `Previous conversation context:\n${historySummary}\n\nFollow-up instruction from operator:\n${userMessage}`
        : userMessage,
      timeoutMs,
    })

    await db
      .update(runs)
      .set({ externalSessionId: started.sessionId })
      .where(eq(runs.id, row.run.id))

    let interrupted = false
    for await (const ev of runtime.streamEvents(runtimeConfig, started.sessionId, {
      timeoutMs,
      workspacePath,
    })) {
      const [currentRun] = await db
        .select({ status: runs.status })
        .from(runs)
        .where(eq(runs.id, row.run.id))
        .limit(1)
      if (currentRun?.status === "interrupted") {
        await runtime.interrupt(runtimeConfig, started.sessionId, workspacePath).catch(() => {})
        interrupted = true
        break
      }

      seq += 1
      await db.insert(runEvents).values({
        runId: row.run.id,
        seq,
        type: ev.type,
        payloadJson: ev as unknown as Record<string, unknown>,
      })
      await publishEvent({
        type: "run_event",
        organizationId: row.project.organizationId,
        projectId: row.project.id,
        projectSlug: row.project.slug,
        repoFullName: row.project.repoFullName,
        runId: row.run.id,
        event: ev,
        at: ev.at,
      })

      if (ev.type === "error" && !ev.recoverable) {
        throw new Error(ev.message)
      }
    }

    if (!interrupted) {
      if (row.run.workspacePath && row.run.workItemRef && row.role.slug !== "planner") {
        const workspace = createWorkspaceAdapter(WORK_DIR)
        const hasChanges = await workspace.hasChanges(row.run.workspacePath).catch(() => false)
        if (hasChanges) {
          const vcsCreds = await decryptJsonCredentials(row.vcs.credentialsEnc)
          const vcsToken = vcsCreds.token ?? ""
          if (vcsToken) {
            const branchName = `agent/${row.role.slug}/issue-${row.run.workItemRef}`.replace(
              /[^a-zA-Z0-9/_-]/g,
              "-",
            )
            await workspace.commitAndPush({
              workspacePath: row.run.workspacePath,
              branch: branchName,
              message: `Follow-up update for #${row.run.workItemRef}`,
              defaultBranch: row.project.defaultBranch,
              authToken: vcsToken,
            })
          }
        }
      }

      await db
        .update(runs)
        .set({ status: "succeeded", finishedAt: new Date() })
        .where(eq(runs.id, row.run.id))
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    log(`follow-up run ${row.run.id} failed: ${errMsg}`)
    seq += 1
    await db.insert(runEvents).values({
      runId: row.run.id,
      seq,
      type: "error",
      payloadJson: { type: "error", message: errMsg, recoverable: false, at: new Date().toISOString() },
    })
    await db
      .update(runs)
      .set({ status: "failed", errorMessage: errMsg, finishedAt: new Date() })
      .where(eq(runs.id, row.run.id))
  }

  await publishEvent({
    type: "run_finished",
    organizationId: row.project.organizationId,
    projectId: row.project.id,
    projectSlug: row.project.slug,
    repoFullName: row.project.repoFullName,
    runId: row.run.id,
    at: new Date().toISOString(),
  })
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

    if (job.kind === "salvage_run") {
      await processSalvageRun(job)
    } else if (job.kind === "follow_up_run") {
      await processFollowUpRun(job)
    } else {
      await processDispatchPass(job)
    }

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
