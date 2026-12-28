import { PostgresNotifyEventBus } from "@/adapters/events/postgres-notify"
import { getPool } from "@/adapters/persistence/postgres/client"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<Response> {
  const encoder = new TextEncoder()
  const databaseUrl = process.env.DATABASE_URL

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      let unsubscribe: (() => Promise<void>) | null = null

      const send = (event: string, data: unknown) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          closed = true
        }
      }

      send("connected", { ok: true, at: new Date().toISOString() })

      const keepalive = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"))
        } catch {
          closed = true
        }
      }, 15_000)

      if (databaseUrl) {
        try {
          const bus = new PostgresNotifyEventBus(getPool(), databaseUrl)
          unsubscribe = await bus.subscribe<Record<string, unknown>>("agentops_events", (payload) => {
            send("activity", payload)
          })
        } catch (error) {
          send("error", {
            message: error instanceof Error ? error.message : "Unable to subscribe to live events",
          })
        }
      }

      request.signal.addEventListener("abort", () => {
        closed = true
        clearInterval(keepalive)
        if (unsubscribe) {
          void unsubscribe()
        }
        try {
          controller.close()
        } catch {
          // Stream already closed.
        }
      })
    },
  })

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  })
}
