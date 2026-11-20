// Creates, removes or shows the GitHub webhook that points at this agent-ops.
//   npm run hook -- create | delete | status
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const env = Object.fromEntries(
  readFileSync(join(root, ".env"), "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
)
const { repository } = JSON.parse(readFileSync(join(root, "dispatcher", "agents.json"), "utf8"))
const gh = (args, input) =>
  execFileSync("gh", args, { encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "inherit"] })

const hooks = () => JSON.parse(gh(["api", `repos/${repository}/hooks`]))
const ours = () => hooks().find((h) => h.config?.url === env.WEBHOOK_URL)

const events = ["issues", "pull_request", "issue_comment", "pull_request_review", "check_suite"]

const commands = {
  create() {
    const existing = ours()
    if (existing) {
      if (events.every((e) => existing.events.includes(e)))
        return console.log(`Already exists on ${repository}.`)
      const body = JSON.stringify({ events })
      gh(["api", "-X", "PATCH", `repos/${repository}/hooks/${existing.id}`, "--input", "-"], body)
      return console.log(`Updated webhook ${existing.id} events: ${events.join(",")}`)
    }
    const body = JSON.stringify({
      name: "web",
      active: true,
      events,
      config: { url: env.WEBHOOK_URL, content_type: "json", secret: env.WEBHOOK_SECRET },
    })
    const hook = JSON.parse(gh(["api", "-X", "POST", `repos/${repository}/hooks`, "--input", "-"], body))
    console.log(`Created webhook ${hook.id} on ${repository} -> ${env.WEBHOOK_URL}`)
  },
  delete() {
    const hook = ours()
    if (!hook) return console.log("No webhook to delete.")
    gh(["api", "-X", "DELETE", `repos/${repository}/hooks/${hook.id}`])
    console.log(`Deleted webhook ${hook.id}.`)
  },
  status() {
    const hook = ours()
    if (!hook) return console.log("No webhook.")
    console.log(`Webhook ${hook.id} active=${hook.active} events=${hook.events.join(",")}`)
    console.log(`Last response: ${hook.last_response?.code ?? "-"} ${hook.last_response?.message ?? ""}`)
  },
}

const command = commands[process.argv[2]]
if (!command) {
  console.error("Usage: hook.mjs create|delete|status")
  process.exit(1)
}
command()
