import { Client, type Pool } from "pg"
import type { EventBusPort } from "@/core/ports"

function sanitizeChannel(channel: string): string {
  const normalized = channel.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase()
  if (!normalized || normalized.length > 63) {
    throw new Error(`Invalid Postgres NOTIFY channel: ${channel}`)
  }
  return normalized
}

export class PostgresNotifyEventBus implements EventBusPort {
  constructor(
    private readonly pool: Pool,
    private readonly connectionString: string,
  ) {}

  async publish<T>(channel: string, payload: T): Promise<void> {
    const safeChannel = sanitizeChannel(channel)
    await this.pool.query("SELECT pg_notify($1, $2)", [safeChannel, JSON.stringify(payload)])
  }

  async subscribe<T>(channel: string, handler: (payload: T) => void): Promise<() => Promise<void>> {
    const safeChannel = sanitizeChannel(channel)
    const client = new Client({ connectionString: this.connectionString })
    await client.connect()
    await client.query(`LISTEN "${safeChannel}"`)

    client.on("notification", (msg) => {
      if (msg.channel !== safeChannel || !msg.payload) return
      try {
        handler(JSON.parse(msg.payload) as T)
      } catch {
        // Ignore malformed JSON payloads on pub/sub channel.
      }
    })

    return async () => {
      await client.query(`UNLISTEN "${safeChannel}"`).catch(() => {})
      await client.end().catch(() => {})
    }
  }
}
