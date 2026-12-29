import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { PostgresNotifyEventBus } from "@/adapters/events/postgres-notify"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb, getPool } from "@/adapters/persistence/postgres/client"
import { auditLogs, projects, vcsConnections } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"

export const dynamic = "force-dynamic"

const createProjectSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  repoFullName: z.string().trim().min(3).max(200),
  vcsKind: z.enum(["github_pat", "gitlab"]).default("gitlab"),
  apiBaseUrl: z.string().trim().url().optional().or(z.literal("")),
  accessToken: z.string().trim().optional(),
  defaultBranch: z.string().trim().min(1).max(100).default("main"),
  maxConcurrentJobs: z.coerce.number().int().min(1).max(10).default(1),
  webhookSecret: z.string().trim().optional(),
})

export async function GET(): Promise<NextResponse> {
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const rows = await db
    .select({
      id: projects.id,
      slug: projects.slug,
      repoFullName: projects.repoFullName,
      defaultBranch: projects.defaultBranch,
      maxConcurrentJobs: projects.maxConcurrentJobs,
      maxReviewRounds: projects.maxReviewRounds,
      enabled: projects.enabled,
      createdAt: projects.createdAt,
      vcsKind: vcsConnections.kind,
      vcsName: vcsConnections.name,
      vcsConfig: vcsConnections.configJson,
      hasAccessToken: vcsConnections.credentialsEnc,
      hasWebhookSecret: vcsConnections.webhookSecretEnc,
    })
    .from(projects)
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .where(eq(projects.organizationId, org.id))
    .orderBy(desc(projects.createdAt))

  return NextResponse.json({
    projects: rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      repoFullName: r.repoFullName,
      defaultBranch: r.defaultBranch,
      maxConcurrentJobs: r.maxConcurrentJobs,
      maxReviewRounds: r.maxReviewRounds,
      enabled: r.enabled,
      createdAt: r.createdAt,
      vcsKind: r.vcsKind,
      vcsName: r.vcsName,
      apiBaseUrl: typeof r.vcsConfig?.apiBaseUrl === "string" ? r.vcsConfig.apiBaseUrl : null,
      hasAccessToken: Boolean(r.hasAccessToken),
      hasWebhookSecret: Boolean(r.hasWebhookSecret),
    })),
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = createProjectSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid project payload", issues: parsed.error.issues },
      { status: 400 },
    )
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const needsEncryption = Boolean(parsed.data.webhookSecret || parsed.data.accessToken)
  let store: AesGcmSecretStore | null = null
  if (needsEncryption) {
    const encryptionKey = process.env.ENCRYPTION_KEY
    if (!encryptionKey || encryptionKey.length < 16) {
      return NextResponse.json(
        { error: "ENCRYPTION_KEY is not configured on the server" },
        { status: 500 },
      )
    }
    store = new AesGcmSecretStore(encryptionKey)
  }

  const credentialsEnc =
    store && parsed.data.accessToken
      ? await store.encrypt(JSON.stringify({ token: parsed.data.accessToken }))
      : null
  const webhookSecretEnc =
    store && parsed.data.webhookSecret ? await store.encrypt(parsed.data.webhookSecret) : null

  const defaultApiBase =
    parsed.data.vcsKind === "gitlab" ? "https://gitlab.com/api/v4" : "https://api.github.com"
  const apiBaseUrl = parsed.data.apiBaseUrl || defaultApiBase

  const [vcs] = await db
    .insert(vcsConnections)
    .values({
      organizationId: org.id,
      name: `${parsed.data.slug} (${parsed.data.vcsKind})`,
      kind: parsed.data.vcsKind,
      credentialsEnc,
      webhookSecretEnc,
      configJson: { apiBaseUrl },
    })
    .returning()

  if (!vcs) {
    return NextResponse.json({ error: "Failed to create VCS connection" }, { status: 500 })
  }

  try {
    const [created] = await db
      .insert(projects)
      .values({
        organizationId: org.id,
        vcsConnectionId: vcs.id,
        slug: parsed.data.slug,
        repoFullName: parsed.data.repoFullName,
        defaultBranch: parsed.data.defaultBranch,
        maxConcurrentJobs: parsed.data.maxConcurrentJobs,
      })
      .returning()

    if (created) {
      await db.insert(auditLogs).values({
        organizationId: org.id,
        action: "project.created",
        targetType: "project",
        targetId: created.id,
        metadataJson: { slug: created.slug, repoFullName: created.repoFullName },
      })

      const databaseUrl = process.env.DATABASE_URL
      if (databaseUrl) {
        const bus = new PostgresNotifyEventBus(getPool(), databaseUrl)
        await bus.publish("agentops_events", {
          type: "project_created",
          organizationId: org.id,
          projectId: created.id,
          slug: created.slug,
          repoFullName: created.repoFullName,
          at: new Date().toISOString(),
        })
      }
    }

    return NextResponse.json({ project: created }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create project"
    const isDuplicate = message.toLowerCase().includes("unique") || message.includes("23505")
    return NextResponse.json(
      { error: isDuplicate ? "A project with this slug already exists" : message },
      { status: isDuplicate ? 409 : 500 },
    )
  }
}
