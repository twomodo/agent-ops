// Receives GitHub webhooks and runs a dispatcher pass after each burst of relevant events.
// Runs one pass at start and every few minutes too, to catch up on events it missed.
import { createServer } from "node:http"
import { runPass } from "./dispatch.mjs"
import { createScheduler, relevantEvents, validSignature } from "./trigger.mjs"

const port = Number(process.env.PORT ?? 8790)
const secret = process.env.WEBHOOK_SECRET
const log = (message) => console.log(`${new Date().toISOString()} ${message}`)

if (!secret) {
  console.error("WEBHOOK_SECRET is not set.")
  process.exit(1)
}

// A pass only starts jobs; a finished job asks for another pass, as an idle agent may find work.
const scheduler = createScheduler(() => runPass({ onJobDone: () => scheduler.schedule() }), {
  delayMs: Number(process.env.DEBOUNCE_MS ?? 20_000),
  log,
})

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.end(scheduler.isRunning() ? "ok (pass running)\n" : "ok\n")
    return
  }
  if (req.method !== "POST" || req.url !== "/github") {
    res.writeHead(404).end()
    return
  }
  const chunks = []
  req.on("data", (c) => chunks.push(c))
  req.on("end", () => {
    const body = Buffer.concat(chunks)
    if (!validSignature(secret, body, req.headers["x-hub-signature-256"])) {
      res.writeHead(401).end()
      return
    }
    const event = req.headers["x-github-event"]
    if (relevantEvents.has(event)) {
      const payload = JSON.parse(body.toString("utf8"))
      const target =
        payload.issue?.number ??
        payload.pull_request?.number ??
        payload.check_suite?.pull_requests?.[0]?.number ??
        "?"
      log(`event ${event}.${payload.action ?? ""} #${target}`)
      scheduler.schedule()
    } else {
      log(`event ${event} ignored`)
    }
    res.writeHead(202).end()
  })
}).listen(port, () => {
  log(`listening on :${port}`)
  scheduler.schedule()
})

// Webhooks are lost while the tunnel is down, so a pass also runs every few minutes.
setInterval(() => scheduler.schedule(), Number(process.env.PASS_INTERVAL_MS ?? 10 * 60_000))
