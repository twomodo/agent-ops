import type { AgentRole, ModelRef, NormalizedAgentEvent, Project } from "../domain/types"
import { isSameModel, resolveFallbackDecision } from "../policies/dispatch-policy"
import type {
  AgentRuntimePort,
  ObservabilityPort,
  ResolvedProvider,
  RuntimeConfig,
  TraceContext,
} from "../ports"

export interface ExecuteRunInput {
  readonly runId: string
  readonly project: Project
  readonly role: AgentRole
  readonly runtime: AgentRuntimePort
  readonly runtimeConfig: RuntimeConfig
  readonly observability: ObservabilityPort
  readonly model: ModelRef
  readonly provider?: ResolvedProvider
  readonly workspacePath: string
  readonly title: string
  readonly prompt: string
  readonly workItemRef?: string
  readonly timeoutMs: number
  readonly onSessionStarted?: (sessionId: string, traceUrl?: string) => Promise<void>
  readonly onEvent?: (event: NormalizedAgentEvent) => Promise<void>
  readonly onObservabilityError?: (error: unknown) => void
}

export interface ExecuteRunResult {
  readonly status: "succeeded" | "failed"
  readonly sessionId?: string
  readonly traceUrl?: string
  readonly finalMessage: string
  readonly error?: string
  readonly durationMs: number
}

export async function executeAgentRun(input: ExecuteRunInput): Promise<ExecuteRunResult> {
  const startedAt = Date.now()
  const traceCtx: TraceContext = {
    traceId: `run-${input.runId}`,
    runId: input.runId,
    organizationId: input.project.organizationId,
    projectSlug: input.project.slug,
    agentRole: input.role.slug,
    runtimeKind: input.runtime.kind,
    workItemRef: input.workItemRef,
  }

  const trace = await input.observability
    .startRunTrace(traceCtx, {
      title: input.title,
      model: `${input.model.providerId}/${input.model.modelId}`,
    })
    .catch((err) => {
      input.onObservabilityError?.(err)
      return { externalUrl: undefined }
    })

  let activeModel = input.model
  let sessionId: string | undefined
  let finalMessage = ""

  try {
    try {
      const started = await input.runtime.startSession({
        runtimeConfig: input.runtimeConfig,
        role: input.role,
        model: activeModel,
        provider: input.provider,
        workspacePath: input.workspacePath,
        title: input.title,
        prompt: input.prompt,
        timeoutMs: input.timeoutMs,
      })
      sessionId = started.sessionId
    } catch (startErr) {
      const decision = resolveFallbackDecision(input.role.fallbackPolicy, "unavailable")
      if (decision.action === "fail") throw startErr
      activeModel = decision.target
      const started = await input.runtime.startSession({
        runtimeConfig: input.runtimeConfig,
        role: input.role,
        model: activeModel,
        provider: input.provider,
        workspacePath: input.workspacePath,
        title: input.title,
        prompt: input.prompt,
        timeoutMs: input.timeoutMs,
      })
      sessionId = started.sessionId
    }

    await input.onSessionStarted?.(sessionId, trace.externalUrl)

    const promptEvent: NormalizedAgentEvent = {
      type: "message",
      role: "system",
      text: input.prompt,
      model: activeModel,
      at: new Date().toISOString(),
    }
    await input.onEvent?.(promptEvent)
    await input.observability
      .recordEvent(traceCtx, promptEvent)
      .catch((err) => input.onObservabilityError?.(err))

    for await (const event of input.runtime.streamEvents(input.runtimeConfig, sessionId, {
      timeoutMs: input.timeoutMs,
      workspacePath: input.workspacePath,
    })) {
      if (event.type === "message" && event.model && !isSameModel(activeModel, event.model)) {
        await input.runtime
          .interrupt(input.runtimeConfig, sessionId, input.workspacePath)
          .catch(() => {})
        throw new Error(
          `Silent model fallback detected: expected ${activeModel.providerId}/${activeModel.modelId}, got ${event.model.providerId}/${event.model.modelId}`,
        )
      }

      if (event.type === "message" && event.role === "assistant") {
        finalMessage = event.text
      }

      await input.onEvent?.(event)
      await input.observability
        .recordEvent(traceCtx, event)
        .catch((err) => input.onObservabilityError?.(err))

      if (event.type === "error" && !event.recoverable) {
        throw new Error(event.message)
      }
    }

    const durationMs = Date.now() - startedAt
    await input.observability
      .endRunTrace(traceCtx, { status: "succeeded", durationMs })
      .catch((err) => input.onObservabilityError?.(err))

    return {
      status: "succeeded",
      sessionId,
      traceUrl: trace.externalUrl,
      finalMessage,
      durationMs,
    }
  } catch (error) {
    const durationMs = Date.now() - startedAt
    const message = error instanceof Error ? error.message : String(error)
    await input.observability
      .endRunTrace(traceCtx, { status: "failed", error: message, durationMs })
      .catch((err) => input.onObservabilityError?.(err))

    return {
      status: "failed",
      sessionId,
      traceUrl: trace.externalUrl,
      finalMessage,
      error: message,
      durationMs,
    }
  }
}
