import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { LocalCloneWorkspaceAdapter } from "./adapter"

test("LocalCloneWorkspaceAdapter refuses to push to protected branches", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-ops-ws-"))
  try {
    const adapter = new LocalCloneWorkspaceAdapter(root)
    await assert.rejects(
      () =>
        adapter.commitAndPush({
          workspacePath: root,
          branch: "main",
          message: "nope",
          defaultBranch: "main",
        }),
      /protected branch/,
    )
    await adapter.discard(join(root, "does-not-exist"))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
