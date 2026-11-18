// Pure helpers that read issue and pull request text, kept apart from dispatch.mjs so they can be
// tested without GitHub or agents.json.
export const marker = "<!-- agent-dispatcher"

// People whose comments may steer an agent. Anyone else's text never reaches a prompt.
const trusted = new Set(["OWNER", "MEMBER", "COLLABORATOR"])

export function section(body, heading) {
  const match = new RegExp(`### ${heading}\\s*\\n([\\s\\S]*?)(?=\\n### |$)`).exec(body ?? "")
  return match ? match[1].trim() : ""
}

// Only lines like "- #123" under "Depends on" count; a "#" elsewhere in the text does not.
export function dependencyRefs(body) {
  return [...section(body, "Depends on").matchAll(/^\s*-\s+#(\d+)\b/gm)].map((m) => m[1])
}

// Comments by trusted people after the dispatcher's latest review, for the fix prompt.
export function commentsSince(comments) {
  const last = comments.findLastIndex((c) => c.body.startsWith(`${marker} review`))
  if (last === -1) return "(none)"
  const picked = comments
    .slice(last + 1)
    .filter((c) => !c.body.startsWith(marker) && trusted.has(c.authorAssociation))
  if (picked.length === 0) return "(none)"
  return picked
    .map((c) => `@${c.author?.login ?? "unknown"} (${c.createdAt}):\n${c.body}`)
    .join("\n\n")
}
