import { hostname } from "node:os"
import { PostgresNotifyEventBus } from "../adapters/events/postgres-notify"
import { checkDatabaseHealth, closeDb, getPool } from "../adapters/persistence/postgres/client"
import { PostgresQueueAdapter } from "../adapters/queue/postgres-queue"

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5_000)
const LEASE_SECONDS = Number(process.env.WORKER_LEASE_SECONDS ?? 300)
const WORKER_ID = process.env.WORKER_ID ?? `${hostname()}-${process.pid}`

function log(message: string): void {
  console.log(`${new Date().toISOString()} [worker:${WORKER_ID}] ${message}`)
}

let running = true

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
    const databaseUrl = process.env.DATABASE_URL
    if (databaseUrl) {
      const bus = new PostgresNotifyEventBus(pool, databaseUrl)
      await bus.publish("agentops_events", {
        type: "job_claimed",
        jobId: job.id,
        organizationId: job.organizationId,
        projectId: job.projectId,
        kind: job.kind,
        workerId: WORKER_ID,
        at: new Date().toISOString(),
      })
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
