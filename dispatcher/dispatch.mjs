// Agent dispatcher: hands GitHub issues and pull requests to OpenCode agents by label.
// Agents run as sessions on the owner's OpenCode service (opencode.mjs) and only edit a fresh
// clone; this module commits, pushes and opens pull requests, and never touches main.
//
//   node dispatch.mjs            one pass: every enabled agent takes at most one job
//   node dispatch.mjs --dry-run  print the jobs it would run and stop
//   server.mjs                   runs a pass whenever GitHub reports a change
import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { commitAndPush, pushFix, run } from "./git.mjs"
import {
  checksGreen,
  commentsSince,
  dependencyRefs,
  marker,
  retryableRead,
  transientFailure,
} from "./github.mjs"
import { runSession } from "./opencode.mjs"
import { discard } from "./workdir.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const config = JSON.parse(readFileSync(join(here, "agents.json"), "utf8"))
// WORK_DIR must be the same absolute path on the host, where the agents run, and in the container.
const workDir = process.env.WORK_DIR ?? join(here, "..", "work")
const logDir = process.env.LOG_DIR ?? join(here, "..", "logs")

mkdirSync(logDir, { recursive: true })
mkdirSync(workDir, { recursive: true })

function log(message) {
  const line = `${new Date().toISOString()} ${message}`
  console.log(line)
}

function ghRun(args) {
  for (let attempt = 1; ; attempt++) {
    try {
      return run("gh", args)
    } catch (error) {
      if (attempt >= 4 || !retryableRead(args, error)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_000 * attempt)
    }
  }
}
const gh = (...args) => ghRun([...args, "--repo", config.repository])
const ghJson = (...args) => JSON.parse(gh(...args))

// ---- reading GitHub ----------------------------------------------------------------------------

const labelNames = (item) => item.labels.map((l) => l.name)
const agentOf = (item) =>
  labelNames(item)
    .find((n) => n.startsWith("agent:"))
    ?.slice("agent:".length)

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
    "number,title,body,labels,isDraft,headRefName,headRefOid,comments,closingIssuesReferences,statusCheckRollup,mergeable",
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
  return dependencyRefs(issue.body).some(
    (n) => ghRun(["api", `repos/${config.repository}/issues/${n}`, "--jq", ".state"]) !== "closed",
  )
}

// ---- choosing jobs -----------------------------------------------------------------------------

// Agents with a job running. A pass gives work only to idle agents, so a reviewer is not held up
// while the coder works on a long issue.
const busy = new Set()

function chooseJobs() {
  const enabled = Object.entries(config.agents)
    .filter(([, a]) => a.enabled)
    .map(([name]) => name)
  const prs = openPullRequests()
  const inProgress = issues("status:in-progress")
  const ready = issues("status:ready").sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const linked = new Set(prs.flatMap((p) => p.closingIssuesReferences.map((i) => i.number)))
  // The planner reviews ADR pull requests and the owner accepts them by merging; no agent review.
  const adrIssues = new Set(
    inProgress.filter((i) => labelNames(i).includes("needs-adr")).map((i) => i.number),
  )
  const isAdr = (p) => p.closingIssuesReferences.some((i) => adrIssues.has(i.number))
  let migrationBusy = inProgress.some((i) => addsMigration(i.body))
  const jobs = []
  // GitHub runs no CI on a pull request that conflicts with main, so nothing would happen to it.
  const conflicts = prs.filter(
    (p) => agentOf(p) && p.mergeable === "CONFLICTING" && !labelNames(p).includes("needs-owner"),
  )
  const workable = prs.filter((p) => p.mergeable !== "CONFLICTING")
  // Agents the owner drives by hand (jobs without "implement") still review automatically.
  const may = (agent, kind) =>
    (config.agents[agent].jobs ?? ["implement", "review", "fix"]).includes(kind)

  for (const agent of enabled) {
    if (busy.has(agent)) continue
    const fix = workable.find(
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

    const review = workable.find((p) => {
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
      if (isAdr(p)) return false
      // Review only a commit whose CI has finished green; a check_suite event brings us back.
      if (!checksGreen(p.statusCheckRollup)) return false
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
  // At most maxJobs at once. Fixes and reviews go first, so a pull request does not wait behind
  // new work; a job left out is chosen again by the next pass.
  const free = (config.maxJobs ?? Infinity) - busy.size
  const order = ["fix", "review", "implement"]
  jobs.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  return { jobs: jobs.slice(0, Math.max(free, 0)), conflicts }
}

// ---- running an agent --------------------------------------------------------------------------

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all))
}

function prompt(kind, values) {
  return fill(readFileSync(join(here, "prompts", `${kind}.md`), "utf8"), values)
}

async function runAgent(agent, text, cwd, logFile, title) {
  appendFileSync(logFile, `\n$ opencode --agent ${config.agents[agent].opencodeAgent} (${title})\n`)
  const result = await runSession({
    agent: config.agents[agent].opencodeAgent,
    title,
    directory: cwd,
    text,
    timeoutMs: config.timeoutMinutes * 60_000,
    onStart: (id) => appendFileSync(logFile, `session ${id}\n`),
    // A final answer has SUBJECT or BLOCKED (parseResult) or a review VERDICT; anything else is a
    // pause.
    accept: (text) => /^(SUBJECT|VERDICT):/m.test(text) || /^BLOCKED:/.test(text),
    wrapUp: { text: readFileSync(join(here, "prompts", "wrap-up.md"), "utf8"), ms: 30 * 60_000 },
  })
  appendFileSync(logFile, `${result.text}\n`)
  return result.text
}

function prepareClone(name, ref) {
  const dir = join(workDir, name)
  discard(workDir, dir)
  run("git", ["clone", "--quiet", `https://github.com/${config.repository}.git`, dir])
  run("git", ["switch", "--quiet", "--detach", ref], { cwd: dir })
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
  const result = parseResult(
    await runAgent(agent, text, dir, logFile, `#${issue.number} ${issue.title}`),
  )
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
  openPullRequest(
    branch,
    "--title",
    result.subject,
    "--label",
    `agent:${agent}`,
    "--body",
    `${result.description}\n\nCloses #${issue.number}\n\nImplemented by \`agent:${agent}\` through the agent dispatcher.`,
  )
}

// Creating a pull request is not idempotent, so after a dropped connection it is retried only
// when GitHub shows no open pull request for the branch.
function openPullRequest(branch, ...args) {
  for (let attempt = 1; ; attempt++) {
    try {
      return gh("pr", "create", "--base", "main", "--head", branch, ...args)
    } catch (error) {
      if (attempt >= 4 || !transientFailure(error)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000 * attempt)
      const open = ghJson("pr", "list", "--state", "open", "--head", branch, "--json", "number")
      if (open.length > 0) return
    }
  }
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
  const out = await runAgent(agent, text, dir, logFile, `Review PR #${pr.number} ${pr.title}`)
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
    comments: commentsSince(pr.comments),
  })
  const result = parseResult(
    await runAgent(agent, text, dir, logFile, `Fix PR #${pr.number} ${pr.title}`),
  )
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
  const logFile = join(logDir, `${job.kind}-${(job.issue ?? job.pr).number}-${job.agent}.log`)
  log(`start ${job.kind} ${target} with ${job.agent} (log: ${logFile})`)
  try {
    await handlers[job.kind](job, logFile)
    log(`done ${job.kind} ${target}`)
  } catch (error) {
    log(`failed ${job.kind} ${target}: ${error.message}`)
    appendFileSync(logFile, `\nFAILED: ${error.stack}\n`)
    const message = `${marker} error -->\nThe agent dispatcher failed on this ${job.kind} job with \`agent:${job.agent}\`: ${error.message.split("\n")[0]}\nThe dispatcher's log has the details.`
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

// One pass: choose jobs for idle agents and start them. The caller makes sure only one pass runs
// at a time. The pass returns once the jobs have started; `jobs` settles when they end, and
// onJobDone runs after each one so the caller can look for more work.
export async function runPass({ dryRun = false, onJobDone = () => {} } = {}) {
  const { jobs, conflicts } = chooseJobs()
  for (const pr of conflicts) {
    log(`${dryRun ? "would flag" : "flag"} PR #${pr.number}: conflicts with main`)
    if (dryRun) continue
    setLabels("pr", pr.number, ["needs-owner"], [])
    comment(
      "pr",
      pr.number,
      `${marker} conflict -->\nThis pull request conflicts with \`main\`, so CI does not run and the dispatcher cannot review or fix it. Merge \`main\` into the branch and resolve the conflict, then remove \`needs-owner\`.`,
    )
  }
  if (jobs.length === 0) log(busy.size === 0 ? "nothing to do" : "nothing new to start")
  for (const job of jobs) {
    const target = job.issue ? `issue #${job.issue.number}` : `PR #${job.pr.number}`
    if (dryRun) log(`would ${job.kind} ${target} with ${job.agent}`)
  }
  if (dryRun) return { jobs: Promise.resolve() }
  const running = jobs.map((job) => {
    busy.add(job.agent)
    return runJob(job).finally(() => {
      busy.delete(job.agent)
      onJobDone()
    })
  })
  return { jobs: Promise.all(running) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { jobs } = await runPass({ dryRun: process.argv.includes("--dry-run") })
  await jobs
}
