import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { PostgresNotifyEventBus } from "@/adapters/events/postgres-notify"
import { getDb, getPool } from "@/adapters/persistence/postgres/client"
import { projects, vcsConnections } from "@/adapters/persistence/postgres/schema"
import { PostgresQueueAdapter } from "@/adapters/queue/postgres-queue"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import { GitLabAdapter } from "@/adapters/vcs/gitlab/adapter"

export const dynamic = "force-dynamic"

export async function POST(request: Request): Promise<NextResponse> {
  const rawBytes = new Uint8Array(await request.arrayBuffer())
  const headers: Record<string, string> = {}
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })

  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(rawBytes).toString("utf8"))
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const gitlab = new GitLabAdapter("")
  const signal = gitlab.parseWebhook(headers, payload)
  if (!signal) {
    return NextResponse.json({ accepted: false, ignored: true }, { status: 202 })
  }

  const db = getDb()
  const matched = await db
    .select({
      project: projects,
      connection: vcsConnections,
    })
    .from(projects)
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .where(eq(projects.repoFullName, signal.repoFullName))
    .limit(1)

  const row = matched[0]
  if (!row || !row.project.enabled) {
    return NextResponse.json({ accepted: false, reason: "project_not_found" }, { status: 202 })
  }

  let secret = process.env.GITLAB_WEBHOOK_SECRET ?? process.env.WEBHOOK_SECRET ?? ""
  if (row.connection.webhookSecretEnc && process.env.ENCRYPTION_KEY) {
    const store = new AesGcmSecretStore(process.env.ENCRYPTION_KEY)
    secret = await store.decrypt(row.connection.webhookSecretEnc)
  }

  if (!gitlab.verifyWebhook(headers, rawBytes, secret)) {
    return NextResponse.json({ error: "Invalid webhook token" }, { status: 401 })
  }

  const pool = getPool()
  const queue = new PostgresQueueAdapter(pool)
  const enqueued = await queue.enqueue({
    organizationId: row.project.organizationId,
    projectId: row.project.id,
    kind: "dispatch_pass",
    dedupeKey: `dispatch_pass:${row.project.id}`,
    payload: {
      vcs: "gitlab",
      event: signal.event,
      action: signal.action ?? null,
      targetRef: signal.targetRef ?? null,
    },
  })

  const databaseUrl = process.env.DATABASE_URL
  if (databaseUrl) {
    const bus = new PostgresNotifyEventBus(pool, databaseUrl)
    await bus.publish("agentops_events", {
      type: "webhook_received",
      organizationId: row.project.organizationId,
      projectId: row.project.id,
      jobId: enqueued.id,
      signal,
      at: new Date().toISOString(),
    })
  }

  return NextResponse.json({ accepted: true, jobId: enqueued.id }, { status: 202 })
}
