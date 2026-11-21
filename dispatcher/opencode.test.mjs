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
