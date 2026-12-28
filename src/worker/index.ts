import { checkDatabaseHealth, closeDb } from "../adapters/persistence/postgres/client"

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 10_000)

function log(message: string): void {
  console.log(`${new Date().toISOString()} [worker] ${message}`)
}

let running = true

async function tick(): Promise<void> {
  const health = await checkDatabaseHealth()
  if (!health.ok) {
    log(`waiting for PostgreSQL (${health.error ?? "unavailable"})`)
    return
  }
  log("heartbeat ok; ready for Phase 2 job queue polling")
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
