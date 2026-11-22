import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const dir = mkdtempSync(join(tmpdir(), "agents-opencode-"))
process.env.OPENCODE_SERVICE_FILE = join(dir, "service.json")
writeFileSync(process.env.OPENCODE_SERVICE_FILE, JSON.stringify({ password: "p" }))
const { finalText, runSession } = await import("./opencode.mjs")

test("the final answer is the text of the newest assistant message", () => {
  const messages = [
    { type: "idle", outcome: "succeeded" },
    {
      type: "assistant",
      content: [
        { type: "reasoning", text: "hidden" },
        { type: "text", text: "SUBJECT: Do it" },
        { type: "text", text: "Body" },
      ],
    },
    { type: "assistant", content: [{ type: "text", text: "older" }] },
  ]
  assert.equal(finalText(messages), "SUBJECT: Do it\nBody")
  assert.equal(finalText([]), "")
})

test("polling survives a service that is briefly out of reach", async () => {
  const replies = [
    { id: "ses_1" },
    { time: { created: 1 } },
    new TypeError("fetch failed"),
    [
      { type: "idle", outcome: "succeeded", time: { created: 2 } },
      { type: "assistant", content: [{ type: "text", text: "SUBJECT: Done" }] },
    ],
  ]
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    const next = replies.shift()
    if (next instanceof Error) throw next
    return new Response(JSON.stringify({ data: next }))
  }
  try {
    const result = await runSession({
      agent: "coder",
      title: "t",
      directory: "/x",
      text: "go",
      timeoutMs: 60_000,
      pollMs: 1,
    })
    assert.deepEqual(result, { id: "ses_1", text: "SUBJECT: Done" })
  } finally {
    globalThis.fetch = original
  }
})

test("an idle without an accepted answer waits for the session to carry on", async () => {
  const idle = (created) => ({ type: "idle", outcome: "succeeded", time: { created } })
  const said = (text) => ({ type: "assistant", content: [{ type: "text", text }] })
  const replies = [
    { id: "ses_2" },
    { time: { created: 1 } },
    [idle(2), said("Checking the last test.")],
    [said("working"), idle(2), said("Checking the last test.")],
    [idle(3), said("SUBJECT: Done"), idle(2)],
  ]
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ data: replies.shift() }))
  try {
    const result = await runSession({
      agent: "coder",
      title: "t",
      directory: "/x",
      text: "go",
      timeoutMs: 60_000,
      pollMs: 1,
      accept: (text) => text.startsWith("SUBJECT:"),
    })
    assert.deepEqual(result, { id: "ses_2", text: "SUBJECT: Done" })
  } finally {
    globalThis.fetch = original
  }
})

test("an unaccepted answer is returned when the session stays idle", async () => {
  const replies = [
    { id: "ses_3" },
    { time: { created: 1 } },
    [
      { type: "idle", outcome: "succeeded", time: { created: 2 } },
      { type: "assistant", content: [{ type: "text", text: "no subject" }] },
    ],
  ]
  const original = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: replies.length > 1 ? replies.shift() : replies[0] }))
  try {
    const result = await runSession({
      agent: "coder",
      title: "t",
      directory: "/x",
      text: "go",
      timeoutMs: 60_000,
      pollMs: 1,
      graceMs: 20,
      accept: () => false,
    })
    assert.deepEqual(result, { id: "ses_3", text: "no subject" })
  } finally {
    globalThis.fetch = original
  }
})

test("at the time limit the session is stopped once and asked to wrap up", async () => {
  const calls = []
  let wrapped = false
  let interrupted = false
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    calls.push(`${init.method} ${path}`)
    let data
    if (path.endsWith("/session")) data = { id: "ses_4" }
    else if (path.endsWith("/prompt")) {
      wrapped = JSON.parse(init.body).text === "finish"
      data = { time: { created: wrapped ? 10 : 1 } }
    } else if (path.endsWith("/interrupt")) {
      interrupted = true
      data = null
    } else if (!interrupted) data = []
    else if (!wrapped) data = [{ type: "idle", outcome: "interrupted", time: { created: 5 } }]
    else
      data = [
        { type: "idle", outcome: "succeeded", time: { created: 11 } },
        { type: "assistant", content: [{ type: "text", text: "SUBJECT: Done" }] },
      ]
    return new Response(JSON.stringify({ data }))
  }
  try {
    const result = await runSession({
      agent: "coder",
      title: "t",
      directory: "/x",
      text: "go",
      timeoutMs: 0,
      pollMs: 1,
      wrapUp: { text: "finish", ms: 60_000 },
    })
    assert.deepEqual(result, { id: "ses_4", text: "SUBJECT: Done" })
    assert.equal(calls.filter((c) => c.endsWith("/interrupt")).length, 1)
  } finally {
    globalThis.fetch = original
  }
})
