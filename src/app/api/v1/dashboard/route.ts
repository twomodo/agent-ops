import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { checkDatabaseHealth, getDb } from "@/adapters/persistence/postgres/client"
import { jobQueue, projects } from "@/adapters/persistence/postgres/schema"

export const dynamic = "force-dynamic"

export async function GET(): Promise<NextResponse> {
  const dbHealth = await checkDatabaseHealth()
  if (!dbHealth.ok) {
    return NextResponse.json(
      {
        databaseOk: false,
        counts: { projects: 0, activeJobs: 0, completedJobs: 0, failedJobs: 0 },
        recentJobs: [],
      },
      { status: 200 },
    )
  }

  const org = await ensureDefaultOrganization()
  const db = getDb()

  const orgProjects = await db
    .select()
    .from(projects)
    .where(eq(projects.organizationId, org.id))

  const jobs = await db
    .select({
      id: jobQueue.id,
      projectId: jobQueue.projectId,
      projectSlug: projects.slug,
      repoFullName: projects.repoFullName,
      kind: jobQueue.kind,
      status: jobQueue.status,
      attempts: jobQueue.attempts,
      createdAt: jobQueue.createdAt,
    })
    .from(jobQueue)
    .innerJoin(projects, eq(jobQueue.projectId, projects.id))
    .where(eq(jobQueue.organizationId, org.id))
    .orderBy(desc(jobQueue.createdAt))
    .limit(25)

  const activeJobs = jobs.filter((j) => j.status === "pending" || j.status === "locked").length
  const completedJobs = jobs.filter((j) => j.status === "completed").length
  const failedJobs = jobs.filter((j) => j.status === "failed").length

  return NextResponse.json({
    databaseOk: true,
    organization: { id: org.id, slug: org.slug, name: org.name },
    counts: {
      projects: orgProjects.length,
      activeJobs,
      completedJobs,
      failedJobs,
    },
    recentJobs: jobs,
  })
}
