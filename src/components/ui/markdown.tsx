"use client"

import { isValidElement, memo, type ReactNode } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  ChartBlockRenderer,
  MermaidBlockRenderer,
  MetricsBlockRenderer,
} from "@/components/ui/visual-blocks"
import { parseChartBlock, parseMetricsBlock } from "@/core/domain/visual-blocks"
import { cn } from "@/lib/cn"

interface MarkdownContentProps {
  readonly content: string
  readonly className?: string
}

const REMARK_PLUGINS = [remarkGfm]

function extractFencedCode(children: ReactNode): { language: string; code: string } | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null
  const cls = children.props.className ?? ""
  const match = cls.match(/language-([a-zA-Z0-9_-]+)/)
  if (!match?.[1]) return null
  const raw = Array.isArray(children.props.children)
    ? children.props.children.join("")
    : typeof children.props.children === "string"
      ? children.props.children
      : ""
  return { language: match[1].toLowerCase(), code: raw.trim() }
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-4 text-lg font-semibold tracking-tight text-foreground first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-3.5 text-base font-semibold tracking-tight text-foreground first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 text-sm font-semibold text-foreground first:mt-0">{children}</h3>
  ),
  p: ({ children }) => <p className="leading-relaxed text-foreground">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 ps-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 ps-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-s-2 border-primary/50 ps-3 italic text-muted-foreground">
      {children}
    </blockquote>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-primary underline underline-offset-2 hover:opacity-80"
    >
      {children}
    </a>
  ),
  pre: ({ children }) => {
    const fenced = extractFencedCode(children)
    if (fenced?.language === "chart" || fenced?.language === "charts") {
      const spec = parseChartBlock(fenced.code)
      if (spec) return <ChartBlockRenderer spec={spec} />
    }
    if (fenced?.language === "metrics" || fenced?.language === "kpi") {
      const spec = parseMetricsBlock(fenced.code)
      if (spec) return <MetricsBlockRenderer spec={spec} />
    }
    if (fenced?.language === "mermaid" && fenced.code) {
      return <MermaidBlockRenderer code={fenced.code} />
    }
    return (
      <pre
        dir="ltr"
        className="overflow-x-auto rounded-md border border-border bg-background/80 p-3 font-mono text-xs leading-relaxed text-foreground"
      >
        {children}
      </pre>
    )
  },
  code: ({ className: codeClassName, children }) => {
    const isBlock = Boolean(codeClassName?.includes("language-"))
    if (isBlock) {
      return <code className={cn("font-mono text-xs", codeClassName)}>{children}</code>
    }
    return (
      <code
        dir="ltr"
        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground"
      >
        {children}
      </code>
    )
  },
  table: ({ children }) => (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border bg-muted/60 px-2.5 py-1.5 text-start font-medium text-foreground">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/60 px-2.5 py-1.5 text-start text-muted-foreground">
      {children}
    </td>
  ),
  hr: () => <hr className="my-3 border-border" />,
}

export const MarkdownContent = memo(function MarkdownContent({
  content,
  className,
}: MarkdownContentProps): React.ReactElement {
  return (
    <div dir="auto" className={cn("space-y-2.5 text-sm leading-relaxed text-foreground", className)}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {content}
      </ReactMarkdown>
    </div>
  )
})
