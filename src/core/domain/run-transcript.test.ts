import assert from "node:assert/strict"
import test from "node:test"
import { projectRunTranscript, type RawRunEvent } from "./run-transcript"

const t0 = "2026-12-30T13:38:15.000Z"

test("projectRunTranscript groups consecutive exploration tools, parses todowrite, and aggregates totals", () => {
  const events: RawRunEvent[] = [
    {
      id: "e1",
      seq: 1,
      type: "message",
      payloadJson: { role: "system", text: "Fix #22", model: { providerId: "litellm", modelId: "gpt-6.2-sol" } },
      createdAt: t0,
    },
    {
      id: "e2",
      seq: 2,
      type: "status",
      payloadJson: { status: "running" },
      createdAt: t0,
    },
    {
      id: "e3",
      seq: 3,
      type: "tool_result",
      payloadJson: {
        tool: "read",
        ok: true,
        summary: "<path>/work/agent-ops/issue-22/AGENTS.md</path><content>1: # Rules (End of file - total 80 lines)</content>",
      },
      createdAt: t0,
    },
    {
      id: "e4",
      seq: 4,
      type: "usage",
      payloadJson: { inputTokens: 4000, outputTokens: 120, costUsd: 0.012 },
      createdAt: t0,
    },
    {
      id: "e5",
      seq: 5,
      type: "tool_result",
      payloadJson: {
        tool: "grep",
        ok: true,
        summary: "No files found",
      },
      createdAt: t0,
    },
    {
      id: "e6",
      seq: 6,
      type: "tool_result",
      payloadJson: {
        tool: "todowrite",
        ok: true,
        summary: JSON.stringify([
          { content: "Update langfuse.ts", status: "in_progress", priority: "high" },
          { content: "Run pnpm check", status: "pending", priority: "high" },
        ]),
      },
      createdAt: t0,
    },
    {
      id: "e7",
      seq: 7,
      type: "tool_call",
      payloadJson: { tool: "apply_patch", summary: "Invoked apply_patch" },
      createdAt: t0,
    },
    {
      id: "e8",
      seq: 8,
      type: "tool_result",
      payloadJson: {
        tool: "apply_patch",
        ok: true,
        summary: "Success. Updated the following files:\nM src/adapters/observability/langfuse.ts",
      },
      createdAt: t0,
    },
    {
      id: "e9",
      seq: 9,
      type: "usage",
      payloadJson: { inputTokens: 5000, outputTokens: 380, costUsd: 0.028 },
      createdAt: t0,
    },
    {
      id: "e10",
      seq: 10,
      type: "message",
      payloadJson: { role: "assistant", text: "Done fixing Langfuse v4 URLs." },
      createdAt: t0,
    },
  ]

  const projected = projectRunTranscript(events)

  assert.deepEqual(
    projected.items.map((i) => i.kind),
    ["message", "exploration_group", "todo_update", "tool_activity", "message"],
  )

  const exploration = projected.items[1]
  assert.equal(exploration?.kind, "exploration_group")
  if (exploration?.kind === "exploration_group") {
    assert.equal(exploration.activities.length, 2)
    assert.equal(exploration.activities[0]?.label, "Read AGENTS.md")
    assert.equal(exploration.activities[0]?.detail, "80 lines")
  }

  const patch = projected.items[3]
  assert.equal(patch?.kind, "tool_activity")
  if (patch?.kind === "tool_activity") {
    assert.equal(patch.activity.label, "Edited src/adapters/observability/langfuse.ts")
    assert.equal(patch.activity.pending, false)
  }

  assert.deepEqual(projected.changedFiles, ["src/adapters/observability/langfuse.ts"])
  assert.equal(projected.todos.length, 2)
  assert.equal(projected.todos[0]?.status, "in_progress")
  assert.equal(projected.totals.inputTokens, 9000)
  assert.equal(projected.totals.outputTokens, 500)
  assert.ok(Math.abs(projected.totals.costUsd - 0.04) < 1e-9)
})
