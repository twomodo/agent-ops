import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import { isProtectedBranch } from "@/core/policies/dispatch-policy"
import type { WorkspacePort } from "@/core/ports"

function authArgs(authToken?: string): string[] {
  if (!authToken) return []
  const basic = Buffer.from(`oauth2:${authToken}`).toString("base64")
  return ["-c", `http.extraHeader=Authorization: Basic ${basic}`]
}

function runGit(args: string[], cwd?: string, authToken?: string): string {
  try {
    return execFileSync("git", [...authArgs(authToken), ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim()
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    const sanitized = raw.replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/=]+/gi, "Authorization: [REDACTED]")
    throw new Error(sanitized)
  }
}

export class LocalCloneWorkspaceAdapter implements WorkspacePort {
  constructor(private readonly rootDir: string) {
    mkdirSync(this.rootDir, { recursive: true })
  }

  async prepareClone(input: {
    readonly projectSlug: string
    readonly repoUrl: string
    readonly workKey: string
    readonly baseBranch: string
    readonly branch?: string
    readonly authToken?: string
  }): Promise<{ readonly path: string }> {
    const projectDir = join(this.rootDir, input.projectSlug)
    mkdirSync(projectDir, { recursive: true })
    const targetPath = join(projectDir, input.workKey)

    if (existsSync(targetPath)) {
      await this.discard(targetPath)
    }

    runGit(
      ["clone", "--branch", input.baseBranch, "--single-branch", input.repoUrl, targetPath],
      undefined,
      input.authToken,
    )
    runGit(["config", "user.name", "AgentOps Bot"], targetPath)
    runGit(["config", "user.email", "agent-ops@local"], targetPath)

    if (input.branch && !isProtectedBranch(input.branch, input.baseBranch)) {
      runGit(["checkout", "-B", input.branch], targetPath)
    }

    return { path: targetPath }
  }

  async hasChanges(workspacePath: string): Promise<boolean> {
    if (!existsSync(workspacePath)) return false
    const status = runGit(["status", "--porcelain"], workspacePath)
    if (status.length > 0) return true
    try {
      const ahead = runGit(["rev-list", "--count", "@{u}..HEAD"], workspacePath)
      return Number(ahead) > 0
    } catch {
      return false
    }
  }

  async commitAndPush(input: {
    readonly workspacePath: string
    readonly branch: string
    readonly message: string
    readonly defaultBranch: string
    readonly authToken?: string
  }): Promise<{ readonly sha: string }> {
    if (isProtectedBranch(input.branch, input.defaultBranch)) {
      throw new Error(`Refusing to push to protected branch "${input.branch}"`)
    }

    runGit(["checkout", "-B", input.branch], input.workspacePath)
    runGit(["add", "-A"], input.workspacePath)
    const staged = runGit(["status", "--porcelain"], input.workspacePath)
    if (staged.length > 0) {
      runGit(["-c", "commit.gpgsign=false", "commit", "-m", input.message], input.workspacePath)
    }
    runGit(["push", "-u", "origin", input.branch], input.workspacePath, input.authToken)
    const sha = runGit(["rev-parse", "HEAD"], input.workspacePath)
    return { sha }
  }

  async discard(workspacePath: string): Promise<void> {
    if (!existsSync(workspacePath)) return
    const trashDir = join(this.rootDir, ".trash")
    mkdirSync(trashDir, { recursive: true })
    const parked = join(trashDir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    renameSync(workspacePath, parked)
    rmSync(parked, { recursive: true, force: true })
  }
}
