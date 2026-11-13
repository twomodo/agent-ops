import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { commitAndPush, pushFix, run } from "./git.mjs"

// Test repositories never sign, whatever the user's global git configuration says.
process.env.GIT_CONFIG_COUNT = "1"
process.env.GIT_CONFIG_KEY_0 = "commit.gpgsign"
process.env.GIT_CONFIG_VALUE_0 = "false"

const base = mkdtempSync(join(tmpdir(), "agents-git-"))
after(() => rmSync(base, { recursive: true, force: true }))

const git = (cwd, ...args) =>
  run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd })

function setup() {
  const dir = mkdtempSync(join(base, "case-"))
  const remote = join(dir, "remote.git")
  const owner = join(dir, "owner")
  run("git", ["init", "--quiet", "--bare", "-b", "main", remote])
  run("git", ["clone", "--quiet", remote, owner])
  writeFileSync(join(owner, "a.txt"), "one\n")
  git(owner, "add", "-A")
  git(owner, "commit", "--quiet", "-m", "init")
  git(owner, "push", "--quiet", "origin", "HEAD:main")
  // The owner is on the pull request branch, as when the fix job failed.
  git(owner, "switch", "--quiet", "-c", "fix/topic")
  writeFileSync(join(owner, "a.txt"), "two\n")
  git(owner, "commit", "--quiet", "-am", "pr")
  git(owner, "push", "--quiet", "origin", "fix/topic")
  // The dispatcher's clone: from the owner's checkout, origin pointed at the real remote.
  const clone = join(dir, "clone")
  run("git", ["clone", "--quiet", owner, clone])
  git(clone, "remote", "set-url", "origin", remote)
  git(clone, "fetch", "--quiet", "origin")
  git(clone, "switch", "--quiet", "--detach", "origin/fix/topic")
  git(clone, "config", "user.name", "t")
  git(clone, "config", "user.email", "t@example.com")
  return { remote, clone }
}

test("a fix reaches the pull request branch when the clone already has that branch", () => {
  const { remote, clone } = setup()
  assert.ok(run("git", ["branch", "--list", "fix/topic"], { cwd: clone }))
  writeFileSync(join(clone, "b.txt"), "fix\n")
  assert.equal(pushFix(clone, "fix/topic", "Fix review findings", "Refs #1"), true)
  assert.equal(run("git", ["show", "fix/topic:b.txt"], { cwd: remote }), "fix")
  assert.equal(
    run("git", ["log", "-1", "--format=%s", "fix/topic"], { cwd: remote }),
    "Fix review findings",
  )
})

test("commitAndPush refuses main", () => {
  const { clone } = setup()
  assert.throws(() => commitAndPush(clone, "main", "x", "y"), /Refusing to push to main/)
})
