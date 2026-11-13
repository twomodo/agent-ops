import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describeJob, dispatcherLogFile, passRunning, renderPlist } from "./launchd.mjs"

test("both plist output paths use the home Logs folder, not the repository volume", () => {
  const logFile = dispatcherLogFile("/Users/owner")
  assert.equal(logFile, "/Users/owner/Library/Logs/coralworks-agents.log")
  const plist = renderPlist({
    label: "com.example.agents",
    node: "/usr/local/bin/node",
    script: "/Volumes/External/repo/scripts/agents/dispatch.mjs",
    root: "/Volumes/External/repo",
    path: "/usr/bin",
    intervalSeconds: 600,
    logFile,
  })
  const out = /<key>StandardOutPath<\/key><string>([^<]*)<\/string>/.exec(plist)?.[1]
  const err = /<key>StandardErrorPath<\/key><string>([^<]*)<\/string>/.exec(plist)?.[1]
  assert.equal(out, logFile)
  assert.equal(err, logFile)
})

test("status keeps a multi-word state and reports the last exit code", () => {
  const info = [
    "gui/501/com.example.agents = {",
    "\tstate = not running",
    "\tlast exit code = 78: EX_CONFIG",
    "}",
  ].join("\n")
  assert.equal(describeJob(info), "Scheduled (not running; last exit: 78: EX_CONFIG)")
})

test("status reports a loaded job that has not exited yet", () => {
  assert.equal(
    describeJob("gui/501/com.example.agents = {\n\tstate = running\n}"),
    "Scheduled (running; last exit: none yet)",
  )
})

test("status reports a job that is not loaded", () => {
  assert.equal(describeJob(""), "Not scheduled")
})

test("a lock left by a dead dispatcher does not count as a running pass", () => {
  const dir = mkdtempSync(join(tmpdir(), "agents-lock-"))
  try {
    const lock = join(dir, "dispatch.lock")
    assert.equal(passRunning(lock), false)
    writeFileSync(lock, "4242")
    assert.equal(
      passRunning(lock, () => false),
      false,
    )
    assert.equal(
      passRunning(lock, (pid) => pid === 4242),
      true,
    )
    writeFileSync(lock, String(process.pid))
    assert.equal(passRunning(lock), true)
    writeFileSync(lock, "garbage")
    assert.equal(passRunning(lock), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
