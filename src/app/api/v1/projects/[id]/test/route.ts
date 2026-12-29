import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { projects, vcsConnections } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import { GitHubAdapter } from "@/adapters/vcs/github/adapter"
import { GitLabAdapter } from "@/adapters/vcs/gitlab/adapter"

export const dynamic = "force-dynamic"

export async function POST(
  _request: Request,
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

  let token = ""
  if (row.vcs.credentialsEnc) {
    const key = process.env.ENCRYPTION_KEY
    if (!key || key.length < 16) {
      return NextResponse.json({ ok: false, details: "ENCRYPTION_KEY missing" }, { status: 500 })
    }
    const raw = await new AesGcmSecretStore(key).decrypt(row.vcs.credentialsEnc)
    token = (JSON.parse(raw) as { token?: string }).token ?? ""
  }

  if (!token) {
    return NextResponse.json({ ok: false, details: "No VCS access token stored for this project" })
  }

  const apiBaseUrl =
    typeof row.vcs.configJson?.apiBaseUrl === "string" ? row.vcs.configJson.apiBaseUrl : undefined

  try {
    const adapter =
      row.vcs.kind === "gitlab"
        ? new GitLabAdapter(token, apiBaseUrl ?? "https://gitlab.com/api/v4")
        : new GitHubAdapter(token, apiBaseUrl ?? "https://api.github.com")

    const items = await adapter.listOpenWorkItems({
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
    })

    return NextResponse.json({
      ok: true,
      openIssuesCount: items.length,
      details: `Connected (${items.length} open issues)`,
    })
  } catch (error) {
    return NextResponse.json({
      ok: false,
      details: error instanceof Error ? error.message : "VCS connection failed",
    })
  }
}
