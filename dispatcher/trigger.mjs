// Webhook signature check and the pass scheduler, kept apart from the server so they can be tested.
import { createHmac, timingSafeEqual } from "node:crypto"

// GitHub signs the raw body with the webhook secret: X-Hub-Signature-256: sha256=<hex>.
export function validSignature(secret, body, header) {
  if (!secret || !header) return false
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`)
  const given = Buffer.from(header)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export const relevantEvents = new Set([
  "issues",
  "pull_request",
  "issue_comment",
  "pull_request_review",
  // CI finished: a pull request waiting for green checks may now be reviewed.
  "check_suite",
])

// Collapses bursts of events into one pass after delayMs, never runs two passes at once, and runs
// one more pass when events arrive during a pass.
export function createScheduler(runPass, { delayMs = 20_000, log = () => {} } = {}) {
  let timer = null
  let running = false
  let again = false

  async function start() {
    timer = null
    if (running) {
      again = true
      return
    }
    running = true
    try {
      await runPass()
    } catch (error) {
      log(`pass failed: ${error.message}`)
    } finally {
      running = false
      if (again) {
        again = false
        schedule()
      }
    }
  }

  function schedule() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(start, delayMs)
  }

  return { schedule, isRunning: () => running }
}
