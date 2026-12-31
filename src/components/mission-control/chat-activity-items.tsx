"use client"

import {
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  FileCode2,
  FolderSearch,
  ListChecks,
  Loader2,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useState } from "react"
import type { TodoItem, ToolActivity } from "@/core/domain/run-transcript"
import { Badge } from "@/components/ui/badge"

function toolIcon(tool: string): React.ReactElement {
  const lower = tool.toLowerCase()
  if (lower === "bash" || lower === "run_command") {
    return <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
  }
  if (lower === "apply_patch" || lower === "edit" || lower === "edit_file" || lower === "write") {
    return <FileCode2 className="h-3.5 w-3.5 text-primary" />
  }
  return <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
}

export function CollapsibleToolItem({
  activity,
  showOutputLabel,
  hideOutputLabel,
}: {
  readonly activity: ToolActivity
  readonly showOutputLabel: string
  readonly hideOutputLabel: string
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const hasOutput = Boolean(activity.output?.trim())

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="rounded-lg border border-border/70 bg-card/60 text-xs"
    >
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => hasOutput && setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start transition-colors hover:bg-muted/40 disabled:cursor-default disabled:hover:bg-transparent"
      >
        <div className="flex min-w-0 items-center gap-2">
          {activity.pending ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          ) : activity.ok ? (
            toolIcon(activity.tool)
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
          )}
          <span className="truncate font-medium text-foreground">{activity.label}</span>
          {activity.detail && (
            <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
              {activity.detail}
            </Badge>
          )}
        </div>
        {hasOutput && (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <span className="hidden sm:inline">{open ? hideOutputLabel : showOutputLabel}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            />
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && activity.output && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden border-t border-border/60"
          >
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words bg-background/70 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
              {activity.output}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

export function ExplorationGroupItem({
  activities,
  summaryLabel,
  showOutputLabel,
  hideOutputLabel,
}: {
  readonly activities: ReadonlyArray<ToolActivity>
  readonly summaryLabel: string
  readonly showOutputLabel: string
  readonly hideOutputLabel: string
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const isPending = activities.some((a) => a.pending)
  const hasError = activities.some((a) => !a.ok)

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="rounded-lg border border-border/60 bg-muted/25 text-xs"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start transition-colors hover:bg-muted/50"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isPending ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          ) : (
            <FolderSearch
              className={`h-3.5 w-3.5 shrink-0 ${hasError ? "text-destructive" : "text-muted-foreground"}`}
            />
          )}
          <span className="font-medium text-muted-foreground">{summaryLabel}</span>
          <span className="hidden truncate font-mono text-[10px] text-muted-foreground/80 md:inline">
            {activities
              .slice(0, 3)
              .map((a) => a.label)
              .join(" · ")}
            {activities.length > 3 ? " …" : ""}
          </span>
        </div>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden border-t border-border/50"
          >
            <div className="flex flex-col gap-1.5 p-2">
              {activities.map((act) => (
                <CollapsibleToolItem
                  key={act.id}
                  activity={act}
                  showOutputLabel={showOutputLabel}
                  hideOutputLabel={hideOutputLabel}
                />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

export function TodoChecklistCard({
  title,
  todos,
  compact = false,
}: {
  readonly title: string
  readonly todos: ReadonlyArray<TodoItem>
  readonly compact?: boolean
}): React.ReactElement {
  const completedCount = todos.filter((t) => t.status === "completed").length

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className={
        compact
          ? "flex flex-col gap-2"
          : "rounded-lg border border-border/70 bg-card/70 p-3 text-xs"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <ListChecks className="h-3.5 w-3.5 text-primary" />
          <span>{title}</span>
        </div>
        <Badge variant="secondary" className="font-mono text-[10px]">
          {completedCount}/{todos.length}
        </Badge>
      </div>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {todos.map((item, idx) => (
          <li key={`${idx}-${item.content}`} className="flex items-start gap-2 text-xs">
            {item.status === "completed" ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
            ) : item.status === "in_progress" ? (
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-pulse text-primary" />
            ) : (
              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
            )}
            <span
              className={
                item.status === "completed"
                  ? "text-muted-foreground line-through"
                  : item.status === "in_progress"
                    ? "font-medium text-foreground"
                    : "text-muted-foreground"
              }
            >
              {item.content}
            </span>
          </li>
        ))}
      </ul>
    </motion.div>
  )
}
