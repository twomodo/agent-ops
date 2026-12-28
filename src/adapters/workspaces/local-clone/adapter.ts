import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import { isProtectedBranch } from "@/core/policies/dispatch-policy"
import type { WorkspacePort } from "@/core/ports"

function runGit(args: string[], cwd?: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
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
  }): Promise<{ readonly path: string }> {
    const projectDir = join(this.rootDir, input.projectSlug)
    mkdirSync(projectDir, { recursive: true })
    const targetPath = join(projectDir, input.workKey)

    if (existsSync(targetPath)) {
      await this.discard(targetPath)
    }

    runGit(["clone", "--branch", input.baseBranch, "--single-branch", input.repoUrl, targetPath])
    return { path: targetPath }
  }

  async commitAndPush(input: {
    readonly workspacePath: string
    readonly branch: string
    readonly message: string
    readonly defaultBranch: string
  }): Promise<{ readonly sha: string }> {
    if (isProtectedBranch(input.branch, input.defaultBranch)) {
      throw new Error(`Refusing to push to protected branch "${input.branch}"`)
    }

    runGit(["checkout", "-B", input.branch], input.workspacePath)
    runGit(["add", "-A"], input.workspacePath)
    runGit(["commit", "-m", input.message], input.workspacePath)
    runGit(["push", "-u", "origin", input.branch], input.workspacePath)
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
