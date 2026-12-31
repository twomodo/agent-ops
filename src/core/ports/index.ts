import type {
  AgentRole,
  ChangeRequest,
  ModelRef,
  NormalizedAgentEvent,
  ObservabilityKind,
  Project,
  ProviderKind,
  RoleKind,
  RuntimeKind,
  TunnelKind,
  VcsKind,
  WorkItem,
} from "../domain/types"

export interface HealthResult {
  readonly ok: boolean
  readonly details?: string
}

export interface RuntimeConfig {
  readonly id: string
  readonly kind: RuntimeKind
  readonly endpointUrl: string | null
  readonly credentials?: Record<string, string>
  readonly config?: Record<string, unknown>
}

export interface ResolvedProvider {
  readonly id: string
  readonly kind: ProviderKind
  readonly baseUrl: string | null
  readonly apiKey?: string
}

export interface AgentRuntimePort {
  readonly kind: RuntimeKind
  checkHealth(config: RuntimeConfig): Promise<HealthResult>
  listModels(
    config: RuntimeConfig,
  ): Promise<ReadonlyArray<{ readonly providerId: string; readonly modelId: string; readonly available: boolean }>>
  syncRole?(config: RuntimeConfig, role: AgentRole): Promise<void>
  startSession(req: {
    readonly runtimeConfig: RuntimeConfig
    readonly role: AgentRole
    readonly model: ModelRef
    readonly provider?: ResolvedProvider
    readonly workspacePath: string
    readonly title: string
    readonly prompt: string
    readonly timeoutMs: number
  }): Promise<{ readonly sessionId: string }>
  streamEvents(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
    options?: { readonly timeoutMs?: number; readonly workspacePath?: string },
  ): AsyncIterable<NormalizedAgentEvent>
  sendMessage(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
    text: string,
    workspacePath?: string,
  ): Promise<void>
  interrupt(
    runtimeConfig: RuntimeConfig,
    sessionId: string,
    workspacePath?: string,
  ): Promise<void>
}

export interface TargetRef {
  readonly type: "issue" | "pull_request"
  readonly ref: string
}

export interface WebhookSignal {
  readonly repoFullName: string
  readonly event: string
  readonly action?: string
  readonly targetRef?: string
}

export interface VcsTrackerPort {
  readonly kind: VcsKind
  verifyWebhook(headers: Record<string, string>, rawBody: Uint8Array, secret: string): boolean
  parseWebhook(headers: Record<string, string>, payload: unknown): WebhookSignal | null
  listOpenWorkItems(project: Project, labels?: ReadonlyArray<string>): Promise<ReadonlyArray<WorkItem>>
  listOpenChangeRequests(project: Project): Promise<ReadonlyArray<ChangeRequest>>
  getWorkItem(project: Project, ref: string): Promise<WorkItem>
  setLabels(
    project: Project,
    target: TargetRef,
    add: ReadonlyArray<string>,
    remove: ReadonlyArray<string>,
  ): Promise<void>
  postComment(project: Project, target: TargetRef, body: string): Promise<void>
  createChangeRequest(
    project: Project,
    input: { readonly title: string; readonly body: string; readonly headBranch: string; readonly baseBranch: string },
  ): Promise<ChangeRequest>
  ensureWebhook?(
    project: Project,
    input: { readonly url: string; readonly secret: string },
  ): Promise<{ readonly id: string; readonly created: boolean; readonly url: string }>
}

export interface TunnelConfig {
  readonly id: string
  readonly kind: TunnelKind
  readonly publicUrl: string | null
  readonly config?: Record<string, unknown>
}

export interface IngressTunnelPort {
  readonly kind: TunnelKind
  validateConfig(config: TunnelConfig): Promise<{ readonly ok: boolean; readonly error?: string }>
  getPublicBaseUrl(config: TunnelConfig): Promise<string | null>
  checkHealth(config: TunnelConfig): Promise<HealthResult & { readonly publicUrl?: string }>
}

export interface TraceContext {
  readonly traceId: string
  readonly runId: string
  readonly organizationId: string
  readonly projectSlug: string
  readonly agentRole: string
  readonly runtimeKind: RuntimeKind
  readonly workItemRef?: string
}

export interface ObservabilityConfig {
  readonly id: string
  readonly kind: ObservabilityKind
  readonly endpointUrl: string | null
  readonly credentials?: Record<string, string>
  readonly config?: Record<string, unknown>
}

export interface ObservabilityPort {
  readonly kind: ObservabilityKind
  checkHealth(config: ObservabilityConfig): Promise<HealthResult>
  startRunTrace(
    ctx: TraceContext,
    metadata?: Record<string, unknown>,
  ): Promise<{ readonly externalUrl?: string }>
  recordEvent(ctx: TraceContext, event: NormalizedAgentEvent): Promise<void>
  recordScore(
    ctx: TraceContext,
    score: { readonly name: string; readonly value: number | string; readonly comment?: string },
  ): Promise<void>
  endRunTrace(
    ctx: TraceContext,
    outcome: { readonly status: string; readonly error?: string; readonly durationMs: number },
  ): Promise<void>
}

export interface WorkspacePort {
  prepareClone(input: {
    readonly projectSlug: string
    readonly repoUrl: string
    readonly workKey: string
    readonly baseBranch: string
    readonly branch?: string
    readonly authToken?: string
  }): Promise<{ readonly path: string }>
  hasChanges(workspacePath: string): Promise<boolean>
  commitAndPush(input: {
    readonly workspacePath: string
    readonly branch: string
    readonly message: string
    readonly defaultBranch: string
    readonly authToken?: string
  }): Promise<{ readonly sha: string }>
  discard(workspacePath: string): Promise<void>
}

export interface EventBusPort {
  publish<T>(channel: string, payload: T): Promise<void>
  subscribe<T>(channel: string, handler: (payload: T) => void): Promise<() => Promise<void>>
}

export interface QueuedJob {
  readonly id: string
  readonly organizationId: string
  readonly projectId: string
  readonly kind: string
  readonly dedupeKey: string
  readonly payload: Record<string, unknown>
  readonly attempts: number
}

export interface JobQueuePort {
  enqueue(job: {
    readonly organizationId: string
    readonly projectId: string
    readonly kind: string
    readonly dedupeKey: string
    readonly payload: Record<string, unknown>
  }): Promise<{ readonly id: string }>
  claimNext(workerId: string, leaseSeconds: number): Promise<QueuedJob | null>
  complete(jobId: string): Promise<void>
  fail(jobId: string, errorMessage: string, retryAfterSeconds?: number): Promise<void>
}

export interface SecretStorePort {
  encrypt(plaintext: string): Promise<string>
  decrypt(ciphertext: string): Promise<string>
}

export interface AuthSession {
  readonly userId: string
  readonly organizationId: string
  readonly role: RoleKind
}

export interface AuthPort {
  getSession(headers: Headers): Promise<AuthSession | null>
  hasRole(session: AuthSession, minimumRole: RoleKind): boolean
}
