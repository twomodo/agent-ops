import assert from "node:assert/strict"
import { test } from "node:test"
import { finalText } from "./opencode.mjs"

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
