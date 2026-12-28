// Enforces Hexagonal Architecture import boundaries defined in AGENTS.md.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const root = process.cwd()
const violations = []

function walk(dir) {
  let files = []
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return files
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      files = files.concat(walk(full))
    } else if (/\.(ts|tsx|mts|mjs)$/.test(entry)) {
      files.push(full)
    }
  }
  return files
}

function extractImports(content) {
  const imports = []
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g
  let match
  while ((match = regex.exec(content)) !== null) {
    imports.push(match[1])
  }
  return imports
}

const forbiddenInCore = [
  /^next(\/|$)/,
  /^react(\/|$)/,
  /^drizzle-orm(\/|$)/,
  /^pg(\/|$)/,
  /^node:child_process$/,
  /^child_process$/,
  /^@\/adapters\//,
  /^@\/app\//,
  /^@\/worker\//,
  /(^|\/)\.\.\/adapters\//,
  /(^|\/)\.\.\/app\//,
  /(^|\/)\.\.\/worker\//,
]

for (const file of walk(join(root, "src/core"))) {
  const content = readFileSync(file, "utf8")
  for (const spec of extractImports(content)) {
    if (forbiddenInCore.some((re) => re.test(spec))) {
      violations.push(`${relative(root, file)}: forbidden import "${spec}" in src/core/`)
    }
  }
}

const forbiddenInAdapters = [/^@\/app\//, /(^|\/)\.\.\/app\//]
for (const file of walk(join(root, "src/adapters"))) {
  const content = readFileSync(file, "utf8")
  for (const spec of extractImports(content)) {
    if (forbiddenInAdapters.some((re) => re.test(spec))) {
      violations.push(`${relative(root, file)}: forbidden import "${spec}" in src/adapters/`)
    }
  }
}

if (violations.length > 0) {
  console.error("Architecture boundary violations found:\n" + violations.map((v) => `  - ${v}`).join("\n"))
  process.exit(1)
}

console.log("Architecture boundary check passed.")
