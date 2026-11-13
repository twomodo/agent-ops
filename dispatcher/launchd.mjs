// Pure helpers for the launchd agent in schedule.mjs, kept apart so they can be tested.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

// launchd opens StandardOutPath itself and may not write to an external volume (exit 78,
// EX_CONFIG), so the dispatcher's own output goes to the user's Logs folder.
export const dispatcherLogFile = (home) => join(home, "Library", "Logs", "coralworks-agents.log")

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")

export function renderPlist({ label, node, script, root, path, intervalSeconds, logFile }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escape(node)}</string>
    <string>${escape(script)}</string>
  </array>
  <key>WorkingDirectory</key><string>${escape(root)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${escape(path)}</string></dict>
  <key>StartInterval</key><integer>${intervalSeconds}</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${escape(logFile)}</string>
  <key>StandardErrorPath</key><string>${escape(logFile)}</string>
</dict>
</plist>
`
}

// Summarizes `launchctl print` output; empty output means the job is not loaded.
export function describeJob(info) {
  if (!info) return "Not scheduled"
  const state = /state = ([^\n]+)/.exec(info)?.[1] ?? "unknown"
  const lastExit = /last exit code = ([^\n]+)/.exec(info)?.[1]
  return `Scheduled (${state}; last exit: ${lastExit ?? "none yet"})`
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === "EPERM"
  }
}

// A pass runs while dispatch.lock names a live process. A crash or SIGKILL can leave the file
// behind; that stale lock does not count.
export function passRunning(lockFile, isAlive = alive) {
  if (!existsSync(lockFile)) return false
  const pid = Number(readFileSync(lockFile, "utf8"))
  return Number.isInteger(pid) && pid > 0 && isAlive(pid)
}
