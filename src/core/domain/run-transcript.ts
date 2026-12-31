export interface RawRunEvent {
  readonly id: string
  readonly seq: number
  readonly type: string
  readonly payloadJson: Record<string, unknown>
  readonly createdAt: string
}

export interface TodoItem {
  readonly content: string
  readonly status: "pending" | "in_progress" | "completed" | "cancelled"
  readonly priority?: string
}

export interface ToolActivity {
  readonly id: string
  readonly seq: number
  readonly tool: string
  readonly label: string
  readonly detail?: string
  readonly output?: string
  readonly ok: boolean
  readonly pending: boolean
  readonly createdAt: string
}

export type TranscriptItem =
  | {
      readonly kind: "message"
      readonly id: string
      readonly seq: number
      readonly role: "system" | "user" | "assistant"
      readonly text: string
      readonly model?: string
      readonly createdAt: string
    }
  | {
      readonly kind: "exploration_group"
      readonly id: string
      readonly activities: ReadonlyArray<ToolActivity>
      readonly createdAt: string
    }
  | {
      readonly kind: "tool_activity"
      readonly id: string
      readonly activity: ToolActivity
      readonly createdAt: string
    }
  | {
      readonly kind: "todo_update"
      readonly id: string
      readonly seq: number
      readonly todos: ReadonlyArray<TodoItem>
      readonly createdAt: string
    }
  | {
      readonly kind: "error"
      readonly id: string
      readonly seq: number
      readonly message: string
      readonly createdAt: string
    }

export interface TranscriptTotals {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costUsd: number
  readonly toolCalls: number
}

export interface ProjectedRunTranscript {
  readonly items: ReadonlyArray<TranscriptItem>
  readonly todos: ReadonlyArray<TodoItem>
  readonly changedFiles: ReadonlyArray<string>
  readonly totals: TranscriptTotals
}

const EXPLORATION_TOOLS = new Set(["read", "grep", "glob", "list", "find", "search", "view_file"])

function stripWorkPrefix(rawPath: string): string {
  const cleaned = rawPath.trim()
  const match = cleaned.match(/^\/work\/[^/]+\/[^/]+\/(.+)$/)
  if (match?.[1]) return match[1]
  return cleaned.replace(/^\/work\//, "")
}

function formatModel(payload: Record<string, unknown>): string | undefined {
  const model = payload.model
  if (model && typeof model === "object") {
    const m = model as { providerId?: string; modelId?: string }
    if (m.modelId) return m.providerId ? `${m.providerId}/${m.modelId}` : m.modelId
  }
  return undefined
}

function parseTodos(raw: string): TodoItem[] | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return null
    const items: TodoItem[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue
      const rec = entry as Record<string, unknown>
      if (typeof rec.content !== "string" || !rec.content.trim()) continue
      const rawStatus = typeof rec.status === "string" ? rec.status : "pending"
      const status: TodoItem["status"] =
        rawStatus === "completed" ||
        rawStatus === "in_progress" ||
        rawStatus === "cancelled" ||
        rawStatus === "pending"
          ? rawStatus
          : "pending"
      items.push({
        content: rec.content.trim(),
        status,
        priority: typeof rec.priority === "string" ? rec.priority : undefined,
      })
    }
    return items.length > 0 ? items : null
  } catch {
    return null
  }
}

function extractChangedFilesFromPatch(output: string): string[] {
  const files: string[] = []
  const regex = /^[AMD]\s+([^\s]+)$/gm
  for (const match of output.matchAll(regex)) {
    if (match[1]) files.push(stripWorkPrefix(match[1]))
  }
  return files
}

function summarizeTool(
  tool: string,
  summary: string,
  input?: Record<string, unknown>,
): { readonly label: string; readonly detail?: string; readonly files: string[] } {
  const lower = tool.toLowerCase()

  if (lower === "read") {
    const pathMatch = summary.match(/<path>([^<]+)<\/path>/)
    const inputPath =
      typeof input?.filePath === "string"
        ? input.filePath
        : typeof input?.path === "string"
          ? input.path
          : undefined
    const filePath = pathMatch?.[1] ?? inputPath
    const linesMatch = summary.match(/total (\d+) lines/i)
    const detail = linesMatch?.[1] ? `${linesMatch[1]} lines` : undefined
    return {
      label: filePath ? `Read ${stripWorkPrefix(filePath)}` : "Read file",
      detail,
      files: [],
    }
  }

  if (lower === "apply_patch" || lower === "edit" || lower === "edit_file" || lower === "write") {
    const files = extractChangedFilesFromPatch(summary)
    const inputPath =
      typeof input?.filePath === "string"
        ? stripWorkPrefix(input.filePath)
        : typeof input?.path === "string"
          ? stripWorkPrefix(input.path)
          : undefined
    if (files.length === 0 && inputPath) files.push(inputPath)
    if (files.length === 1) {
      return { label: `Edited ${files[0]}`, files }
    }
    if (files.length > 1) {
      return { label: `Edited ${files.length} files`, detail: files.join(", "), files }
    }
    return { label: lower === "write" ? "Wrote file" : "Applied patch", files }
  }

  if (lower === "bash" || lower === "run_command") {
    const cmd = typeof input?.command === "string" ? input.command.trim() : undefined
    return {
      label: cmd ? `Ran ${cmd.length > 64 ? `${cmd.slice(0, 61)}...` : cmd}` : "Ran shell command",
      files: [],
    }
  }

  if (lower === "grep") {
    const pattern = typeof input?.pattern === "string" ? input.pattern : undefined
    return { label: pattern ? `Searched "${pattern}"` : "Searched codebase", files: [] }
  }

  if (lower === "glob") {
    const pattern = typeof input?.pattern === "string" ? input.pattern : undefined
    return { label: pattern ? `Matched ${pattern}` : "Listed files", files: [] }
  }

  return { label: `Used ${tool}`, files: [] }
}

/**
 * Projects raw persisted run_events into a clean Chat-First transcript model:
 * - Pairs tool_call + tool_result into single activities
 * - Groups consecutive read-only exploration steps into collapsible exploration_group items
 * - Parses todowrite JSON into structured Todo checklists
 * - Aggregates live token/cost totals and deduplicated changed files
 */
export function projectRunTranscript(events: ReadonlyArray<RawRunEvent>): ProjectedRunTranscript {
  const items: TranscriptItem[] = []
  const changedFileSet = new Set<string>()
  let latestTodos: TodoItem[] = []
  let inputTokens = 0
  let outputTokens = 0
  let costUsd = 0
  let toolCalls = 0

  let explorationBuffer: ToolActivity[] = []
  const flushExploration = (): void => {
    if (explorationBuffer.length === 0) return
    const first = explorationBuffer[0]!
    items.push({
      kind: "exploration_group",
      id: `exp-${first.id}`,
      activities: explorationBuffer,
      createdAt: first.createdAt,
    })
    explorationBuffer = []
  }

  // Track pending tool_call by tool name so its paired tool_result updates it in-place.
  const pendingByTool = new Map<string, { activity: ToolActivity; inExploration: boolean }>()

  for (const ev of events) {
    const p = ev.payloadJson

    if (ev.type === "usage") {
      if (typeof p.inputTokens === "number") inputTokens += p.inputTokens
      if (typeof p.outputTokens === "number") outputTokens += p.outputTokens
      if (typeof p.costUsd === "number") costUsd += p.costUsd
      continue
    }

    if (ev.type === "status") {
      continue
    }

    if (ev.type === "file_changed") {
      if (typeof p.path === "string" && p.path.trim()) {
        changedFileSet.add(stripWorkPrefix(p.path))
      }
      continue
    }

    if (ev.type === "message") {
      flushExploration()
      const text = typeof p.text === "string" ? p.text : ""
      const role =
        p.role === "assistant" || p.role === "user" || p.role === "system" ? p.role : "system"
      items.push({
        kind: "message",
        id: ev.id,
        seq: ev.seq,
        role,
        text,
        model: formatModel(p),
        createdAt: ev.createdAt,
      })
      continue
    }

    if (ev.type === "error") {
      flushExploration()
      const message = typeof p.message === "string" ? p.message : JSON.stringify(p)
      items.push({
        kind: "error",
        id: ev.id,
        seq: ev.seq,
        message,
        createdAt: ev.createdAt,
      })
      continue
    }

    if (ev.type === "tool_call") {
      const tool = typeof p.tool === "string" ? p.tool : "tool"
      const summary = typeof p.summary === "string" ? p.summary : ""
      const input =
        p.input && typeof p.input === "object" ? (p.input as Record<string, unknown>) : undefined
      toolCalls += 1

      if (tool.toLowerCase() === "todowrite") {
        // Wait for todowrite result to render the structured checklist cleanly.
        continue
      }

      const info = summarizeTool(tool, summary, input)
      for (const f of info.files) changedFileSet.add(f)

      const activity: ToolActivity = {
        id: ev.id,
        seq: ev.seq,
        tool,
        label: info.label,
        detail: info.detail,
        ok: true,
        pending: true,
        createdAt: ev.createdAt,
      }

      const isExploration = EXPLORATION_TOOLS.has(tool.toLowerCase())
      if (isExploration) {
        explorationBuffer.push(activity)
        pendingByTool.set(tool, { activity, inExploration: true })
      } else {
        flushExploration()
        items.push({ kind: "tool_activity", id: ev.id, activity, createdAt: ev.createdAt })
        pendingByTool.set(tool, { activity, inExploration: false })
      }
      continue
    }

    if (ev.type === "tool_result") {
      const tool = typeof p.tool === "string" ? p.tool : "tool"
      const summary = typeof p.summary === "string" ? p.summary : ""
      const ok = p.ok !== false

      if (tool.toLowerCase() === "todowrite") {
        const parsedTodos = parseTodos(summary)
        if (parsedTodos) {
          flushExploration()
          latestTodos = parsedTodos
          items.push({
            kind: "todo_update",
            id: ev.id,
            seq: ev.seq,
            todos: parsedTodos,
            createdAt: ev.createdAt,
          })
          continue
        }
      }

      const info = summarizeTool(tool, summary)
      for (const f of info.files) changedFileSet.add(f)

      const existing = pendingByTool.get(tool)
      if (existing) {
        pendingByTool.delete(tool)
        const updated: ToolActivity = {
          ...existing.activity,
          label: info.label !== `Used ${tool}` ? info.label : existing.activity.label,
          detail: info.detail ?? existing.activity.detail,
          output: summary || undefined,
          ok,
          pending: false,
        }
        if (existing.inExploration) {
          const idx = explorationBuffer.findIndex((a) => a.id === existing.activity.id)
          if (idx >= 0) explorationBuffer[idx] = updated
        } else {
          const idx = items.findIndex((it) => it.kind === "tool_activity" && it.id === existing.activity.id)
          if (idx >= 0) {
            items[idx] = {
              kind: "tool_activity",
              id: existing.activity.id,
              activity: updated,
              createdAt: existing.activity.createdAt,
            }
          }
        }
      } else {
        toolCalls += 1
        const activity: ToolActivity = {
          id: ev.id,
          seq: ev.seq,
          tool,
          label: info.label,
          detail: info.detail,
          output: summary || undefined,
          ok,
          pending: false,
          createdAt: ev.createdAt,
        }
        if (EXPLORATION_TOOLS.has(tool.toLowerCase())) {
          explorationBuffer.push(activity)
        } else {
          flushExploration()
          items.push({ kind: "tool_activity", id: ev.id, activity, createdAt: ev.createdAt })
        }
      }
    }
  }

  flushExploration()

  return {
    items,
    todos: latestTodos,
    changedFiles: Array.from(changedFileSet),
    totals: { inputTokens, outputTokens, costUsd, toolCalls },
  }
}
