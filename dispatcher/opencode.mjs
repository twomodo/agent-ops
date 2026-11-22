// Runs an agent as a session on the owner's OpenCode service, so it shows live in OpenCode Desktop.
// The service runs on the host with the owner's subscription logins; this client only talks HTTP.
import { readFileSync } from "node:fs"

const url = process.env.OPENCODE_URL ?? "http://127.0.0.1:49374"
// The service rewrites its password file when it restarts, so read it on every call.
const passwordFile =
  process.env.OPENCODE_SERVICE_FILE ?? `${process.env.HOME}/.config/opencode/service.json`
const auth = () =>
  "Basic " +
  Buffer.from(`opencode:${JSON.parse(readFileSync(passwordFile, "utf8")).password}`).toString(
    "base64",
  )

async function api(method, path, body) {
  const response = await fetch(`${url}/api${path}`, {
    method,
    headers: { authorization: auth(), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`OpenCode ${method} ${path}: ${response.status} ${await response.text()}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text).data : undefined
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The text of the newest assistant message: the agent's final answer.
export function finalText(messages) {
  const last = messages.find((m) => m.type === "assistant")
  return (last?.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n")
    .trim()
}

// Starts a session with the agent in directory, sends text, and resolves with the final answer
// once the session is idle. Rejects when it fails, is interrupted or exceeds timeoutMs.
// A session can go idle midway and then carry on, so an answer that `accept` rejects is kept only
// if the session stays idle for graceMs. At timeoutMs a session with `wrapUp` is stopped once and
// asked to finish with wrapUp.text within wrapUp.ms, so the work done so far is not lost.
// Waits up to a minute for the idle that an interrupt produces.
async function stopped(id, since, pollMs) {
  for (let i = 0; i < 60_000 / pollMs; i++) {
    const messages = await api("GET", `/session/${id}/message?order=desc&limit=5`).catch(() => [])
    if (messages.some((m) => m.type === "idle" && m.time.created >= since)) return
    await sleep(pollMs)
  }
}

export async function runSession({
  agent,
  title,
  directory,
  text,
  timeoutMs,
  onStart,
  pollMs = 10_000,
  accept = () => true,
  graceMs = 30 * 60_000,
  wrapUp = null,
}) {
  const session = await api("POST", "/session", { agent, title, location: { directory } })
  onStart?.(session.id)
  const sent = await api("POST", `/session/${session.id}/prompt`, { text })
  let since = sent.time.created
  let pending = null
  let deadline = Date.now() + timeoutMs
  let wrapping = wrapUp
  let failures = 0
  for (;;) {
    await sleep(pollMs)
    let messages
    try {
      messages = await api("GET", `/session/${session.id}/message?order=desc&limit=50`)
      failures = 0
    } catch (error) {
      // The session keeps running when the service is briefly out of reach; give up after ~5 min.
      if (++failures >= 30) throw error
      continue
    }
    const idle = messages.find((m) => m.type === "idle" && m.time.created >= since)
    if (idle) {
      if (idle.outcome !== "succeeded") {
        throw new Error(`session ${session.id} ended: ${idle.outcome}`)
      }
      const answer = { id: session.id, text: finalText(messages) }
      if (accept(answer.text)) return answer
      pending = { answer, until: Date.now() + graceMs }
      since = idle.time.created + 1
    }
    if (pending && Date.now() > pending.until) return pending.answer
    if (Date.now() > deadline) {
      await api("POST", `/session/${session.id}/interrupt`).catch(() => {})
      if (!wrapping) throw new Error(`session ${session.id} timed out`)
      await stopped(session.id, since, pollMs)
      const asked = await api("POST", `/session/${session.id}/prompt`, { text: wrapping.text })
      since = asked.time.created
      pending = null
      deadline = Date.now() + wrapping.ms
      wrapping = null
    }
  }
}
