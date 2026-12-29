import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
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

test("LocalCloneWorkspaceAdapter clones, detects changes, commits, and pushes feature branch", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-ops-ws-e2e-"))
  const bare = join(root, "remote.git")
  const seed = join(root, "seed")
  const workRoot = join(root, "work")

  try {
    execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "ignore" })
    execFileSync("git", ["clone", bare, seed], { stdio: "ignore" })
    execFileSync("git", ["config", "user.name", "Test"], { cwd: seed })
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: seed })
    writeFileSync(join(seed, "README.md"), "# seed\n")
    execFileSync("git", ["add", "."], { cwd: seed })
    execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-m", "initial"], { cwd: seed })
    execFileSync("git", ["push", "-u", "origin", "main"], { cwd: seed, stdio: "ignore" })

    const adapter = new LocalCloneWorkspaceAdapter(workRoot)
    const { path } = await adapter.prepareClone({
      projectSlug: "agent-ops",
      repoUrl: bare,
      workKey: "issue-5",
      baseBranch: "main",
      branch: "agent/coder/issue-5",
    })

    assert.equal(await adapter.hasChanges(path), false)

    writeFileSync(join(path, "hello.txt"), "autonomous edit\n")
    assert.equal(await adapter.hasChanges(path), true)

    const { sha } = await adapter.commitAndPush({
      workspacePath: path,
      branch: "agent/coder/issue-5",
      message: "feat: implement issue #5",
      defaultBranch: "main",
    })
    assert.match(sha, /^[0-9a-f]{40}$/)

    const remoteHead = execFileSync("git", ["rev-parse", "refs/heads/agent/coder/issue-5"], {
      cwd: bare,
      encoding: "utf8",
    }).trim()
    assert.equal(remoteHead, sha)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
