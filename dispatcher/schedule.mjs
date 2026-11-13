// Starts, stops and shows the scheduled agent dispatcher (a macOS launchd agent).
//   pnpm agents:start    run the dispatcher every intervalSeconds (agents.json) while logged in
//   pnpm agents:stop     stop the schedule and any pass that is running now
//   pnpm agents:status   show whether it is scheduled, running, and the latest log lines
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describeJob, dispatcherLogFile, passRunning, renderPlist } from "./launchd.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, "..", "..")
const config = JSON.parse(readFileSync(join(here, "agents.json"), "utf8"))
const label = "com.twomodo.coralworks.agents"
const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`)
const logDir = join(root, ".local", "agents", "logs")
const logFile = dispatcherLogFile(homedir())
const domain = `gui/${process.getuid()}`

const launchctl = (...args) => {
  try {
    return execFileSync("launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  } catch (error) {
    return String(error.stdout ?? "")
  }
}

const loaded = () => launchctl("print", `${domain}/${label}`) !== ""

// bootout returns before launchd has removed the job, and bootstrap fails while it is still there.
function unload() {
  launchctl("bootout", `${domain}/${label}`)
  const until = Date.now() + 15_000
  while (loaded() && Date.now() < until) execFileSync("sleep", ["0.5"])
}

function start() {
  if (loaded() && passRunning(join(root, ".local", "agents", "dispatch.lock"))) {
    console.error("A pass is running now; restarting would stop it. Try again when it ends.")
    process.exit(1)
  }
  mkdirSync(logDir, { recursive: true })
  mkdirSync(dirname(logFile), { recursive: true })
  mkdirSync(dirname(plist), { recursive: true })
  writeFileSync(
    plist,
    renderPlist({
      label,
      node: process.execPath,
      script: join(here, "dispatch.mjs"),
      root,
      path: process.env.PATH ?? "",
      intervalSeconds: config.intervalSeconds,
      logFile,
    }),
  )
  unload()
  try {
    execFileSync("launchctl", ["bootstrap", domain, plist], { stdio: ["ignore", "pipe", "pipe"] })
  } catch (error) {
    console.error(
      `launchd did not load the dispatcher: ${String(error.stderr ?? error.message).trim()}`,
    )
    process.exit(1)
  }
  console.log(`Scheduled every ${config.intervalSeconds / 60} minutes. Stop with: pnpm agents:stop`)
}

function stop() {
  unload()
  if (existsSync(plist)) rmSync(plist)
  const lock = join(root, ".local", "agents", "dispatch.lock")
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8"))
    try {
      process.kill(-pid, "SIGTERM")
    } catch {
      try {
        process.kill(pid, "SIGTERM")
      } catch {
        // Already gone.
      }
    }
    rmSync(lock, { force: true })
  }
  console.log("Stopped. Start again with: pnpm agents:start")
}

function status() {
  console.log(describeJob(launchctl("print", `${domain}/${label}`)))
  if (existsSync(logFile)) {
    console.log("\nLatest dispatcher log lines:")
    console.log(readFileSync(logFile, "utf8").trim().split("\n").slice(-15).join("\n"))
  }
  const lock = join(root, ".local", "agents", "dispatch.lock")
  console.log(passRunning(lock) ? "\nA pass is running now." : "\nNo pass is running now.")
  // Job logs written in the last hour: what each agent is doing or just did.
  const recent = existsSync(logDir)
    ? readdirSync(logDir)
        .filter((f) => f.endsWith(".log"))
        .map((f) => ({ f, at: statSync(join(logDir, f)).mtimeMs }))
        .filter(({ at }) => Date.now() - at < 60 * 60_000)
        .sort((a, b) => b.at - a.at)
    : []
  for (const { f, at } of recent) {
    console.log(`\n== ${f} (updated ${Math.round((Date.now() - at) / 60_000)} min ago)`)
    console.log(readFileSync(join(logDir, f), "utf8").trim().split("\n").slice(-8).join("\n"))
    console.log(`Follow it live: tail -f ${join(logDir, f)}`)
  }
}

const commands = { start, stop, status }
const command = commands[process.argv[2]]
if (!command) {
  console.error("Usage: schedule.mjs start|stop|status")
  process.exit(1)
}
command()
