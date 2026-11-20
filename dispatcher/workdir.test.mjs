import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { discard } from "./workdir.mjs"

const base = mkdtempSync(join(tmpdir(), "agents-work-"))
after(() => rmSync(base, { recursive: true, force: true }))

test("discard moves a clone away and empties the trash", () => {
  const dir = join(base, "issue-1")
  mkdirSync(join(dir, "node_modules", "a"), { recursive: true })
  writeFileSync(join(dir, "node_modules", "a", "index.js"), "")
  discard(base, dir)
  assert.equal(existsSync(dir), false)
  assert.deepEqual(readdirSync(join(base, ".trash")), [])
})

test("discard accepts a clone that does not exist", () => {
  discard(base, join(base, "issue-2"))
  assert.equal(existsSync(join(base, "issue-2")), false)
})
