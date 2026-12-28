import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import * as schema from "./schema"

let poolInstance: Pool | null = null
let dbInstance: NodePgDatabase<typeof schema> | null = null

export function getPool(): Pool {
  if (!poolInstance) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error("DATABASE_URL environment variable is not set")
    }
    poolInstance = new Pool({ connectionString })
  }
  return poolInstance
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema })
  }
  return dbInstance
}

export async function checkDatabaseHealth(): Promise<{
  readonly configured: boolean
  readonly ok: boolean
  readonly error?: string
}> {
  if (!process.env.DATABASE_URL) {
    return { configured: false, ok: false, error: "DATABASE_URL is not configured" }
  }
  try {
    await getPool().query("SELECT 1")
    return { configured: true, ok: true }
  } catch (error) {
    return {
      configured: true,
      ok: false,
      error: error instanceof Error ? error.message : "Database connection failed",
    }
  }
}

export async function closeDb(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end()
    poolInstance = null
    dbInstance = null
  }
}
