import { NextResponse } from "next/server"
import { checkDatabaseHealth } from "@/adapters/persistence/postgres/client"

export const dynamic = "force-dynamic"

export async function GET(): Promise<NextResponse> {
  const database = await checkDatabaseHealth()
  const ok = !database.configured || database.ok

  return NextResponse.json(
    {
      status: ok ? "ok" : "degraded",
      service: "agent-ops-web",
      timestamp: new Date().toISOString(),
      database,
    },
    { status: ok ? 200 : 503 },
  )
}
