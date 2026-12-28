import type { Pool } from "pg"
import type { JobQueuePort, QueuedJob } from "@/core/ports"

interface JobRow {
  id: string
  organization_id: string
  project_id: string
  kind: string
  dedupe_key: string
  payload_json: Record<string, unknown>
  attempts: number
}

export class PostgresQueueAdapter implements JobQueuePort {
  constructor(private readonly pool: Pool) {}

  async enqueue(job: {
    readonly organizationId: string
    readonly projectId: string
    readonly kind: string
    readonly dedupeKey: string
    readonly payload: Record<string, unknown>
  }): Promise<{ readonly id: string }> {
    const existing = await this.pool.query<{ id: string }>(
      `SELECT id FROM job_queue
       WHERE organization_id = $1 AND dedupe_key = $2 AND status IN ('pending', 'locked')
       LIMIT 1`,
      [job.organizationId, job.dedupeKey],
    )
    const existingId = existing.rows[0]?.id
    if (existingId) {
      return { id: existingId }
    }

    const inserted = await this.pool.query<{ id: string }>(
      `INSERT INTO job_queue (organization_id, project_id, kind, dedupe_key, payload_json, status)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'pending')
       RETURNING id`,
      [job.organizationId, job.projectId, job.kind, job.dedupeKey, JSON.stringify(job.payload)],
    )
    const id = inserted.rows[0]?.id
    if (!id) throw new Error("Failed to enqueue job")
    return { id }
  }

  async claimNext(workerId: string, leaseSeconds: number): Promise<QueuedJob | null> {
    const result = await this.pool.query<JobRow>(
      `WITH next_job AS (
         SELECT id FROM job_queue
         WHERE (status = 'pending' AND run_after <= NOW())
            OR (status = 'locked' AND locked_until <= NOW())
         ORDER BY created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE job_queue q
       SET status = 'locked',
           locked_by = $1,
           locked_until = NOW() + ($2 || ' seconds')::interval,
           attempts = q.attempts + 1
       FROM next_job
       WHERE q.id = next_job.id
       RETURNING q.id, q.organization_id, q.project_id, q.kind, q.dedupe_key, q.payload_json, q.attempts`,
      [workerId, String(leaseSeconds)],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
      id: row.id,
      organizationId: row.organization_id,
      projectId: row.project_id,
      kind: row.kind,
      dedupeKey: row.dedupe_key,
      payload: row.payload_json ?? {},
      attempts: row.attempts,
    }
  }

  async complete(jobId: string): Promise<void> {
    await this.pool.query(
      `UPDATE job_queue SET status = 'completed', locked_until = NULL WHERE id = $1`,
      [jobId],
    )
  }

  async fail(jobId: string, errorMessage: string, retryAfterSeconds?: number): Promise<void> {
    if (retryAfterSeconds !== undefined && retryAfterSeconds > 0) {
      await this.pool.query(
        `UPDATE job_queue
         SET status = 'pending',
             locked_by = NULL,
             locked_until = NULL,
             run_after = NOW() + ($2 || ' seconds')::interval,
             payload_json = payload_json || jsonb_build_object('lastError', $3::text)
         WHERE id = $1`,
        [jobId, String(retryAfterSeconds), errorMessage],
      )
      return
    }
    await this.pool.query(
      `UPDATE job_queue
       SET status = 'failed',
           locked_until = NULL,
           payload_json = payload_json || jsonb_build_object('lastError', $2::text)
       WHERE id = $1`,
      [jobId, errorMessage],
    )
  }
}
