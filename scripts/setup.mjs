// Writes .env for docker compose. Keeps values that are already set; never prints secrets.
//   npm run setup
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const file = join(root, ".env")
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim()

const current = Object.fromEntries(
  (existsSync(file) ? readFileSync(file, "utf8") : "")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
)

// Ten lowercase letters and digits: hard to guess, easy to type.
const subdomain = () => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
  return [...randomBytes(10)].map((b) => chars[b % chars.length]).join("")
}

const values = {
  AGENT_OPS_DIR: root,
  WEBHOOK_SECRET: current.WEBHOOK_SECRET || randomBytes(32).toString("hex"),
  GH_TOKEN: current.GH_TOKEN || sh("gh", ["auth", "token"]),
  GIT_NAME: current.GIT_NAME || sh("git", ["config", "--global", "user.name"]),
  GIT_EMAIL: current.GIT_EMAIL || sh("git", ["config", "--global", "user.email"]),
  TUNNEL_TOKEN: current.TUNNEL_TOKEN ?? "",
  WEBHOOK_URL: current.WEBHOOK_URL || `https://gh-${subdomain()}.twomodo.com/github`,
}

writeFileSync(file, Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n")
chmodSync(file, 0o600)
for (const dir of ["work", "logs"]) mkdirSync(join(root, dir), { recursive: true })

console.log(`Wrote ${file}`)
console.log(`Webhook URL: ${values.WEBHOOK_URL}`)
if (!values.TUNNEL_TOKEN) {
  console.log(
    `Next: create a Cloudflare tunnel with public hostname ${new URL(values.WEBHOOK_URL).host} -> http://dispatcher:8790 and put its token in TUNNEL_TOKEN.`,
  )
}
