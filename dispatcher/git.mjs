// Git steps of the dispatcher, kept apart so they can be tested against local repositories.
import { execFileSync } from "node:child_process"

export function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  }).trim()
}

// Commits every change in dir and pushes HEAD to branch. Returns false when HEAD has nothing
// beyond origin/main.
export function commitAndPush(dir, branch, subject, trailer) {
  if (branch === "main") throw new Error("Refusing to push to main.")
  run("git", ["add", "-A"], { cwd: dir })
  const staged = run("git", ["diff", "--cached", "--name-only"], { cwd: dir })
  if (staged) run("git", ["commit", "--quiet", "-m", subject, "-m", trailer], { cwd: dir })
  const ahead = run("git", ["rev-list", "--count", `origin/main..HEAD`], { cwd: dir })
  if (ahead === "0") return false
  run("git", ["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`], { cwd: dir })
  return true
}

// Pushes a fix made on a detached HEAD to the pull request branch. The clone comes from the
// owner's checkout, which may already have a local branch with that name, so -C resets it.
export function pushFix(dir, branch, subject, trailer) {
  run("git", ["switch", "--quiet", "-C", branch], { cwd: dir })
  return commitAndPush(dir, branch, subject, trailer)
}
