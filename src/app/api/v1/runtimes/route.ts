import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { runtimes } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const createRuntimeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum(["opencode", "openhands", "claude-cli", "codex-cli", "acp", "native"]),
  endpointUrl: z.string().trim().optional(),
  workspaceMode: z.enum(["shared", "remote"]).default("shared"),
  passwordOrToken: z.string().trim().optional(),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()
  const rows = await db
    .select({
      id: runtimes.id,
      name: runtimes.name,
      kind: runtimes.kind,
      endpointUrl: runtimes.endpointUrl,
      workspaceMode: runtimes.workspaceMode,
      enabled: runtimes.enabled,
      hasCredentials: runtimes.credentialsEnc,
      createdAt: runtimes.createdAt,
    })
    .from(runtimes)
    .where(eq(runtimes.organizationId, org.id))
    .orderBy(desc(runtimes.createdAt))

  return NextResponse.json({
    runtimes: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      endpointUrl: r.endpointUrl,
      workspaceMode: r.workspaceMode,
      enabled: r.enabled,
      hasCredentials: Boolean(r.hasCredentials),
      createdAt: r.createdAt,
    })),
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createRuntimeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid runtime payload" }, { status: 400 })
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  let credentialsEnc: string | null = null
  if (parsed.data.passwordOrToken) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ error: "ENCRYPTION_KEY is not configured" }, { status: 500 })
    }
    credentialsEnc = await new AesGcmSecretStore(key).encrypt(
      JSON.stringify({ password: parsed.data.passwordOrToken }),
    )
  }

  const [created] = await db
    .insert(runtimes)
    .values({
      organizationId: org.id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      endpointUrl: parsed.data.endpointUrl || null,
      workspaceMode: parsed.data.workspaceMode,
      credentialsEnc,
    })
    .returning({
      id: runtimes.id,
      name: runtimes.name,
      kind: runtimes.kind,
      endpointUrl: runtimes.endpointUrl,
      workspaceMode: runtimes.workspaceMode,
      enabled: runtimes.enabled,
    })

  return NextResponse.json({ runtime: created }, { status: 201 })
}
