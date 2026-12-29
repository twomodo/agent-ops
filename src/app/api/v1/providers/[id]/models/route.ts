import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { decryptJsonCredentials } from "@/adapters/factory"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { providers } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const [prov] = await db
    .select()
    .from(providers)
    .where(and(eq(providers.id, id), eq(providers.organizationId, org.id)))
    .limit(1)

  if (!prov) {
    return NextResponse.json({ error: "Provider not found" }, { status: 404 })
  }

  const base = prov.baseUrl?.replace(/\/+$/, "")
  if (!base) {
    return NextResponse.json({ models: [] })
  }

  try {
    const creds = await decryptJsonCredentials(prov.credentialsEnc)
    const token = creds.apiKey ?? creds.token ?? creds.secret ?? ""
    const headers: Record<string, string> = {}
    if (token) headers.authorization = `Bearer ${token}`

    const res = await fetch(`${base}/v1/models`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) {
      return NextResponse.json({ models: [], error: `HTTP ${res.status}` })
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> }
    const models = (json.data ?? [])
      .filter((m): m is { id: string } => typeof m.id === "string" && m.id.length > 0)
      .map((m) => ({
        id: m.id,
        providerId: prov.kind,
        modelId: m.id,
        available: true,
      }))

    return NextResponse.json({ models })
  } catch (error) {
    return NextResponse.json({
      models: [],
      error: error instanceof Error ? error.message : "Failed to fetch provider models",
    })
  }
}
