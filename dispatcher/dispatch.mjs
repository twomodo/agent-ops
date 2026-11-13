// Agent dispatcher: hands GitHub issues and pull requests to local coding agents by label.
// Each agent runs on the owner's machine with the owner's own subscription login. Agents only edit
// a fresh clone; this script commits, pushes and opens pull requests, and never touches main.
// See docs/development-process.md ("Agent dispatcher").
//
//   node scripts/agents/dispatch.mjs            one pass: every enabled agent takes at most one job
//   node scripts/agents/dispatch.mjs --dry-run  print the jobs it would run and stop
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { commitAndPush, pushFix, run } from "./git.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, "..", "..")
const config = JSON.parse(readFileSync(join(here, "agents.json"), "utf8"))
const home = join(root, ".local", "agents")
const dryRun = process.argv.includes("--dry-run")
const marker = "<!-- agent-dispatcher"
const children = new Set()

mkdirSync(join(home, "logs"), { recursive: true })
mkdirSync(join(home, "work"), { recursive: true })

function log(message) {
  const line = `${new Date().toISOString()} ${message}`
  console.log(line)
}

const gh = (...args) => run("gh", [...args, "--repo", config.repository])
const ghJson = (...args) => JSON.parse(gh(...args))

// ---- reading GitHub ----------------------------------------------------------------------------

const labelNames = (item) => item.labels.map((l) => l.name)
const agentOf = (item) =>
  labelNames(item)
    .find((n) => n.startsWith("agent:"))
    ?.slice("agent:".length)

function section(body, heading) {
  const match = new RegExp(`### ${heading}\\s*\\n([\\s\\S]*?)(?=\\n### |$)`).exec(body ?? "")
  return match ? match[1].trim() : ""
}
const addsMigration = (body) => /- \[x\] Adds a database migration/i.test(body ?? "")

function openPullRequests() {
  return ghJson(
    "pr",
    "list",
    "--state",
    "open",
    "--limit",
    "100",
    "--json",
    "number,title,body,labels,isDraft,headRefName,headRefOid,comments,closingIssuesReferences",
  )
}

function issues(...labels) {
  return ghJson(
    "issue",
    "list",
    "--state",
    "open",
    "--limit",
    "100",
    ...labels.flatMap((l) => ["--label", l]),
    "--json",
    "number,title,body,labels,createdAt",
  )
}

function issueText(number) {
  if (!number) return "(no linked issue)"
  const issue = ghJson("issue", "view", String(number), "--json", "number,title,body")
  return `#${issue.number} ${issue.title}\n\n${issue.body}`
}

function reviews(pr) {
  return pr.comments
    .filter((c) => c.body.startsWith(`${marker} review`))
    .map((c) => ({
      sha: /sha=(\w+)/.exec(c.body)?.[1],
      verdict: /verdict=(\w+)/.exec(c.body)?.[1],
      body: c.body,
    }))
}

function dependenciesOpen(issue) {
  const refs = [...section(issue.body, "Depends on").matchAll(/#(\d+)/g)].map((m) => m[1])
  return refs.some(
    (n) =>
      run("gh", ["api", `repos/${config.repository}/issues/${n}`, "--jq", ".state"]) !== "closed",
  )
}

// ---- choosing jobs -----------------------------------------------------------------------------

function chooseJobs() {
  const enabled = Object.entries(config.agents)
    .filter(([, a]) => a.enabled)
    .map(([name]) => name)
  const prs = openPullRequests()
  const inProgress = issues("status:in-progress")
  const ready = issues("status:ready").sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const linked = new Set(prs.flatMap((p) => p.closingIssuesReferences.map((i) => i.number)))
  let migrationBusy = inProgress.some((i) => addsMigration(i.body))
  const jobs = []
  // Agents the owner drives by hand (jobs without "implement") still review automatically.
  const may = (agent, kind) =>
    (config.agents[agent].jobs ?? ["implement", "review", "fix"]).includes(kind)

  for (const agent of enabled) {
    const fix = prs.find(
      (p) =>
        may(agent, "fix") &&
        !p.isDraft &&
        agentOf(p) === agent &&
        labelNames(p).includes("review:changes") &&
        !labelNames(p).includes("needs-owner"),
    )
    if (fix) {
      jobs.push({ kind: "fix", agent, pr: fix })
      continue
    }

    const review = prs.find((p) => {
      const author = agentOf(p)
      if (
        !may(agent, "review") ||
        p.isDraft ||
        !author ||
        config.agents[author]?.reviewer !== agent
      )
        return false
      const names = labelNames(p)
      if (names.includes("review:changes") || names.includes("needs-owner")) return false
      return !reviews(p).some((r) => r.sha === p.headRefOid)
    })
    if (review) {
      jobs.push({ kind: "review", agent, pr: review })
      continue
    }

    const issue = ready.find(
      (i) =>
        may(agent, "implement") &&
        agentOf(i) === agent &&
        !linked.has(i.number) &&
        !(addsMigration(i.body) && migrationBusy) &&
        !dependenciesOpen(i),
    )
    if (issue) {
      if (addsMigration(issue.body)) migrationBusy = true
      ready.splice(ready.indexOf(issue), 1)
      jobs.push({ kind: "implement", agent, issue })
    }
  }
  return jobs
}

// ---- running an agent --------------------------------------------------------------------------

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all))
}

function prompt(kind, values) {
  return fill(readFileSync(join(here, "prompts", `${kind}.md`), "utf8"), values)
}

function runAgent(agent, mode, text, cwd, logFile) {
  const output = join(home, "logs", `${Date.now()}-${agent}.last.txt`)
  const [cmd, ...args] = config.agents[agent][mode].map((part) =>
    fill(part, { prompt: text, output }),
  )
  const usesStdin = args.includes("-")
  appendFileSync(logFile, `\n$ ${cmd} ${mode}\n`)
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: [usesStdin ? "pipe" : "ignore", "pipe", "pipe"] })
    children.add(child)
    let stdout = ""
    child.stdout.on("data", (d) => {
      stdout += d
      appendFileSync(logFile, d)
    })
    child.stderr.on("data", (d) => appendFileSync(logFile, d))
    if (usesStdin) child.stdin.end(text)
    const timer = setTimeout(() => child.kill("SIGTERM"), config.timeoutMinutes * 60_000)
    child.on("error", reject)
    child.on("close", (code) => {
      clearTimeout(timer)
      children.delete(child)
      if (code !== 0) return reject(new Error(`${agent} exited with code ${code}`))
      const last = existsSync(output) ? readFileSync(output, "utf8") : stdout
      rmSync(output, { force: true })
      resolve(last.trim())
    })
  })
}

function prepareClone(name, ref) {
  const dir = join(home, "work", name)
  rmSync(dir, { recursive: true, force: true })
  run("git", ["clone", "--quiet", root, dir])
  run("git", ["remote", "set-url", "origin", `https://github.com/${config.repository}.git`], {
    cwd: dir,
  })
  run("git", ["fetch", "--quiet", "origin"], { cwd: dir })
  run("git", ["switch", "--quiet", "--detach", ref], { cwd: dir })
  run("pnpm", ["install", "--frozen-lockfile", "--silent"], { cwd: dir })
  return dir
}

function parseResult(text) {
  if (/^BLOCKED:/m.test(text.split("\n")[0] ?? "")) return { blocked: text }
  const match = /^SUBJECT:\s*(.+)$/m.exec(text)
  if (!match) return { blocked: `BLOCKED: the agent ended without a SUBJECT line.\n\n${text}` }
  return {
    subject: match[1].trim().slice(0, 72),
    description: text.slice(match.index + match[0].length).trim(),
  }
}

function setLabels(kind, number, add, remove) {
  const args = [kind, "edit", String(number)]
  for (const l of add) args.push("--add-label", l)
  for (const l of remove) args.push("--remove-label", l)
  gh(...args)
}

const comment = (kind, number, body) => gh(kind, "comment", String(number), "--body", body)

function branchName(issue) {
  const names = labelNames(issue)
  const type = names.includes("bug")
    ? "fix"
    : names.includes("area:docs")
      ? "docs"
      : names.includes("area:ci")
        ? "chore"
        : "feat"
  const slug = issue.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
  return `${type}/${issue.number}-${slug || "task"}`
}

// ---- jobs --------------------------------------------------------------------------------------

async function implement({ agent, issue }, logFile) {
  setLabels("issue", issue.number, ["status:in-progress"], ["status:ready"])
  comment(
    "issue",
    issue.number,
    `${marker} take -->\nTaken by \`agent:${agent}\` through the agent dispatcher.`,
  )
  const branch = branchName(issue)
  const dir = prepareClone(`issue-${issue.number}`, "origin/main")
  const text = prompt("implement", { agent, ...issue, branch })
  const result = parseResult(await runAgent(agent, "implement", text, dir, logFile))
  if (
    result.blocked ||
    !commitAndPush(dir, branch, result.subject ?? "", `Refs #${issue.number}`)
  ) {
    setLabels("issue", issue.number, ["status:blocked"], ["status:in-progress"])
    comment(
      "issue",
      issue.number,
      `${marker} blocked -->\n\`agent:${agent}\` stopped:\n\n${result.blocked ?? "No changes were made."}`,
    )
    return
  }
  gh(
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    branch,
    "--title",
    result.subject,
    "--label",
    `agent:${agent}`,
    "--body",
    `${result.description}\n\nCloses #${issue.number}\n\nImplemented by \`agent:${agent}\` through the agent dispatcher.`,
  )
}

async function review({ agent, pr }, logFile) {
  const author = agentOf(pr)
  const issueNumber = pr.closingIssuesReferences[0]?.number
  const dir = prepareClone(`review-${pr.number}`, pr.headRefOid)
  const text = prompt("review", {
    agent,
    author,
    number: pr.number,
    title: pr.title,
    issue: issueText(issueNumber),
    description: pr.body,
  })
  const out = await runAgent(agent, "review", text, dir, logFile)
  const verdict = /^VERDICT:\s*approve/im.test(out) ? "approve" : "changes"
  comment(
    "pr",
    pr.number,
    `${marker} review sha=${pr.headRefOid} reviewer=${agent} verdict=${verdict} -->\n**Review by \`agent:${agent}\`** of ${pr.headRefOid.slice(0, 7)}\n\n${out}`,
  )
  if (verdict === "approve") {
    setLabels("pr", pr.number, ["review:approved"], [])
  } else if (
    reviews(pr).filter((r) => r.verdict === "changes").length + 1 >=
    config.maxReviewRounds
  ) {
    setLabels("pr", pr.number, ["needs-owner"], ["review:approved"])
    comment(
      "pr",
      pr.number,
      `${marker} limit -->\nReview rounds reached ${config.maxReviewRounds}; the owner decides.`,
    )
  } else {
    setLabels("pr", pr.number, ["review:changes"], ["review:approved"])
  }
}

async function fix({ agent, pr }, logFile) {
  const last = reviews(pr).at(-1)
  const dir = prepareClone(`fix-${pr.number}`, pr.headRefOid)
  const text = prompt("fix", {
    agent,
    number: pr.number,
    title: pr.title,
    branch: pr.headRefName,
    issue: issueText(pr.closingIssuesReferences[0]?.number),
    review: last?.body ?? "(no review found)",
  })
  const result = parseResult(await runAgent(agent, "implement", text, dir, logFile))
  if (result.blocked) {
    setLabels("pr", pr.number, ["needs-owner"], ["review:changes"])
    comment(
      "pr",
      pr.number,
      `${marker} blocked -->\n\`agent:${agent}\` stopped:\n\n${result.blocked}`,
    )
    return
  }
  if (!run("git", ["status", "--porcelain"], { cwd: dir })) {
    setLabels("pr", pr.number, ["needs-owner"], ["review:changes"])
    comment(
      "pr",
      pr.number,
      `${marker} blocked -->\n\`agent:${agent}\` made no changes:\n\n${result.description}`,
    )
    return
  }
  pushFix(dir, pr.headRefName, result.subject, `Refs #${pr.number}`)
  comment(
    "pr",
    pr.number,
    `${marker} fix -->\n**Changes by \`agent:${agent}\`**\n\n${result.description}`,
  )
  setLabels("pr", pr.number, [], ["review:changes"])
}

const handlers = { implement, review, fix }

async function runJob(job) {
  const target = job.issue ? `issue #${job.issue.number}` : `PR #${job.pr.number}`
  const logFile = join(home, "logs", `${job.kind}-${(job.issue ?? job.pr).number}-${job.agent}.log`)
  log(`start ${job.kind} ${target} with ${job.agent} (log: ${logFile})`)
  try {
    await handlers[job.kind](job, logFile)
    log(`done ${job.kind} ${target}`)
  } catch (error) {
    log(`failed ${job.kind} ${target}: ${error.message}`)
    appendFileSync(logFile, `\nFAILED: ${error.stack}\n`)
    const message = `${marker} error -->\nThe agent dispatcher failed on this ${job.kind} job with \`agent:${job.agent}\`: ${error.message.split("\n")[0]}\nThe owner's local log has the details.`
    try {
      if (job.issue) {
        setLabels("issue", job.issue.number, ["status:blocked"], ["status:in-progress"])
        comment("issue", job.issue.number, message)
      } else {
        setLabels("pr", job.pr.number, ["needs-owner"], [])
        comment("pr", job.pr.number, message)
      }
    } catch (reportError) {
      log(`could not report the failure: ${reportError.message}`)
    }
  }
}

// ---- main --------------------------------------------------------------------------------------

const lock = join(home, "dispatch.lock")
if (existsSync(lock)) {
  const pid = Number(readFileSync(lock, "utf8"))
  try {
    process.kill(pid, 0)
    log(`another dispatcher is running (pid ${pid}); skipping this pass`)
    process.exit(0)
  } catch {
    // The previous dispatcher died; take over its lock.
  }
}
writeFileSync(lock, String(process.pid))
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log(`stopping on ${signal}`)
    for (const child of children) child.kill("SIGTERM")
    rmSync(lock, { force: true })
    process.exit(1)
  })
}
try {
  const jobs = chooseJobs()
  if (jobs.length === 0) log("nothing to do")
  for (const job of jobs) {
    const target = job.issue ? `issue #${job.issue.number}` : `PR #${job.pr.number}`
    if (dryRun) log(`would ${job.kind} ${target} with ${job.agent}`)
  }
  if (!dryRun) await Promise.all(jobs.map(runJob))
} finally {
  rmSync(lock, { force: true })
}
