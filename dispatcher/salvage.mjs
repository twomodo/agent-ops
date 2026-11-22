// Turns a finished OpenCode session into the pull request the dispatcher would have opened, for a
// job the dispatcher gave up on (a dropped connection or the time limit) while the session went on.
// Run inside the container: node salvage.mjs <session id> <issue number>
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { commitAndPush, run } from "./git.mjs"
import { finalText } from "./opencode.mjs"

const [sessionId, number] = process.argv.slice(2)
if (!sessionId || !number) throw new Error("usage: node salvage.mjs <session id> <issue number>")
const config = JSON.parse(readFileSync(new URL("./agents.json", import.meta.url), "utf8"))
const dir = join(process.env.WORK_DIR, `issue-${number}`)
const password = JSON.parse(readFileSync(process.env.OPENCODE_SERVICE_FILE, "utf8")).password
const response = await fetch(
  `${process.env.OPENCODE_URL}/api/session/${sessionId}/message?order=desc&limit=20`,
  { headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` } },
)
const messages = (await response.json()).data
if (messages[0]?.type !== "idle" || messages[0].outcome !== "succeeded") {
  throw new Error("the session is still running or did not succeed")
}
const text = finalText(messages)
const match = /^SUBJECT:\s*(.+)$/m.exec(text)
if (!match) throw new Error(`the final answer has no SUBJECT line:\n${text}`)
const subject = match[1].trim().slice(0, 72)
const description = text.slice(match.index + match[0].length).trim()

const gh = (...args) => run("gh", [...args, "--repo", config.repository])
const issue = JSON.parse(gh("issue", "view", number, "--json", "title,labels"))
const agent =
  issue.labels
    .map((l) => l.name)
    .find((n) => n.startsWith("agent:"))
    ?.slice(6) ?? "coder"
const slug = issue.title
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "")
  .slice(0, 40)
const branch = `feat/${number}-${slug}`
if (!commitAndPush(dir, branch, subject, `Refs #${number}`)) throw new Error("nothing to push")
console.log(
  gh(
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    branch,
    "--title",
    subject,
    "--label",
    `agent:${agent}`,
    "--body",
    `${description}\n\nCloses #${number}\n\nImplemented by \`agent:${agent}\` through the agent dispatcher.`,
  ),
)
gh("issue", "edit", number, "--add-label", "status:in-progress", "--remove-label", "status:blocked")
