import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { PostgresNotifyEventBus } from "@/adapters/events/postgres-notify"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb, getPool } from "@/adapters/persistence/postgres/client"
import { projects } from "@/adapters/persistence/postgres/schema"
import { PostgresQueueAdapter } from "@/adapters/queue/postgres-queue"

export const dynamic = "force-dynamic"

export async function POST(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const found = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
    .limit(1)

  const project = found[0]
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 })
  }

  const pool = getPool()
  const queue = new PostgresQueueAdapter(pool)
  const enqueued = await queue.enqueue({
    organizationId: org.id,
    projectId: project.id,
    kind: "dispatch_pass",
    dedupeKey: `manual_pass:${project.id}:${Date.now()}`,
    payload: {
      source: "manual_ui",
      repoFullName: project.repoFullName,
    },
  })

  const databaseUrl = process.env.DATABASE_URL
  if (databaseUrl) {
    const bus = new PostgresNotifyEventBus(pool, databaseUrl)
    await bus.publish("agentops_events", {
      type: "manual_trigger",
      organizationId: org.id,
      projectId: project.id,
      projectSlug: project.slug,
      repoFullName: project.repoFullName,
      jobId: enqueued.id,
      at: new Date().toISOString(),
    })
  }

  return NextResponse.json({ ok: true, jobId: enqueued.id }, { status: 202 })
}
