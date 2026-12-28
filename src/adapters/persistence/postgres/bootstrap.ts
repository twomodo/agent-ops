import { eq } from "drizzle-orm"
import { getDb } from "./client"
import { organizations } from "./schema"

export async function ensureDefaultOrganization(): Promise<{
  readonly id: string
  readonly slug: string
  readonly name: string
}> {
  const db = getDb()
  const existing = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, "default"))
    .limit(1)

  if (existing[0]) {
    return existing[0]
  }

  const inserted = await db
    .insert(organizations)
    .values({ slug: "default", name: "Default Organization" })
    .onConflictDoNothing()
    .returning()

  if (inserted[0]) {
    return inserted[0]
  }

  const fallback = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, "default"))
    .limit(1)

  if (!fallback[0]) {
    throw new Error("Unable to initialize default organization")
  }
  return fallback[0]
}
