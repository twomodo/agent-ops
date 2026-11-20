// Clearing a clone with node_modules fails now and then with ENOTEMPTY when the work directory is
// a bind mount on the host disk. A clone is moved out of the way instead, which is one rename, and
// the moved copies are removed when that works; a copy that fails to go is tried again later.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs"
import { basename, join } from "node:path"

export function discard(workDir, dir) {
  if (existsSync(dir)) {
    const trash = join(workDir, ".trash")
    mkdirSync(trash, { recursive: true })
    renameSync(dir, join(trash, `${basename(dir)}-${String(Date.now())}`))
  }
  emptyTrash(workDir)
}

export function emptyTrash(workDir) {
  const trash = join(workDir, ".trash")
  if (!existsSync(trash)) return
  for (const name of readdirSync(trash)) {
    try {
      rmSync(join(trash, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Left for the next clone.
    }
  }
}
