import { randomBytes } from "node:crypto"
import { and, desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { getRequestOrigin } from "@/adapters/auth/resolve-oidc"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, projects, tunnels, vcsConnections } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import { GitHubAdapter } from "@/adapters/vcs/github/adapter"
import { GitLabAdapter } from "@/adapters/vcs/gitlab/adapter"

export const dynamic = "force-dynamic"

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params
  const org = await ensureDefaultOrganization()
  const db = getDb()

  const rows = await db
    .select({ project: projects, vcs: vcsConnections })
    .from(projects)
    .innerJoin(vcsConnections, eq(projects.vcsConnectionId, vcsConnections.id))
    .where(and(eq(projects.id, id), eq(projects.organizationId, org.id)))
    .limit(1)

  const row = rows[0]
  if (!row) {
    return NextResponse.json({ ok: false, details: "Project not found" }, { status: 404 })
  }

  const key = process.env.ENCRYPTION_KEY
  if (!key || key.length < 16) {
    return NextResponse.json({ ok: false, details: "ENCRYPTION_KEY is not configured" }, { status: 500 })
  }
  const store = new AesGcmSecretStore(key)

  let token = ""
  if (row.vcs.credentialsEnc) {
    const raw = await store.decrypt(row.vcs.credentialsEnc)
    token = (JSON.parse(raw) as { token?: string }).token ?? ""
  }
  if (!token) {
    return NextResponse.json({
      ok: false,
      details: "Store a VCS Access Token (Maintainer + api) on this project first",
    })
  }

  let webhookSecret = ""
  if (row.vcs.webhookSecretEnc) {
    webhookSecret = await store.decrypt(row.vcs.webhookSecretEnc)
  } else {
    webhookSecret = randomBytes(24).toString("hex")
    const enc = await store.encrypt(webhookSecret)
    await db
      .update(vcsConnections)
      .set({ webhookSecretEnc: enc })
      .where(and(eq(vcsConnections.id, row.vcs.id), eq(vcsConnections.organizationId, org.id)))
  }

  const [activeTunnel] = await db
    .select({ publicUrl: tunnels.publicUrl })
    .from(tunnels)
    .where(and(eq(tunnels.organizationId, org.id), eq(tunnels.enabled, true)))
    .orderBy(desc(tunnels.createdAt))
    .limit(1)

  const baseUrl = (activeTunnel?.publicUrl ?? getRequestOrigin(request)).replace(/\/+$/, "")
  const webhookPath = row.vcs.kind === "gitlab" ? "/api/webhooks/gitlab" : "/api/webhooks/github"
  const webhookUrl = `${baseUrl}${webhookPath}`

  const apiBaseUrl =
    typeof row.vcs.configJson?.apiBaseUrl === "string" ? row.vcs.configJson.apiBaseUrl : undefined

  try {
    const adapter =
      row.vcs.kind === "gitlab"
        ? new GitLabAdapter(token, apiBaseUrl ?? "https://gitlab.com/api/v4")
        : new GitHubAdapter(token, apiBaseUrl ?? "https://api.github.com")

    const result = await adapter.ensureWebhook(
      {
        id: row.project.id,
        organizationId: row.project.organizationId,
        vcsConnectionId: row.project.vcsConnectionId,
        slug: row.project.slug,
        repoFullName: row.project.repoFullName,
        defaultBranch: row.project.defaultBranch,
        maxConcurrentJobs: row.project.maxConcurrentJobs,
        maxReviewRounds: row.project.maxReviewRounds,
        timeoutMinutes: row.project.timeoutMinutes,
        enabled: row.project.enabled,
      },
      { url: webhookUrl, secret: webhookSecret },
    )

    await db.insert(auditLogs).values({
      organizationId: org.id,
      action: "project.webhook_registered",
      targetType: "project",
      targetId: row.project.id,
      metadataJson: { url: result.url, created: result.created, hookId: result.id },
    })

    return NextResponse.json({
      ok: true,
      url: result.url,
      created: result.created,
      details: `${result.created ? "Webhook created" : "Webhook updated"}: ${result.url}`,
    })
  } catch (error) {
    return NextResponse.json({
      ok: false,
      details: error instanceof Error ? error.message : "Failed to register webhook",
    })
  }
}
