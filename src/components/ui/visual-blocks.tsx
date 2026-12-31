"use client"

import { Minus, TrendingDown, TrendingUp } from "lucide-react"
import { motion } from "motion/react"
import { useEffect, useId, useState } from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type {
  ChartBlockSpec,
  MetricsBlockSpec,
  SingleChartSpec,
} from "@/core/domain/visual-blocks"

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: "0.5rem",
  color: "var(--foreground)",
  fontSize: "12px",
}

function SingleChartCard({ chart }: { readonly chart: SingleChartSpec }): React.ReactElement {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      dir="ltr"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card/80 p-3.5"
    >
      {(chart.title || chart.description) && (
        <div className="text-start">
          {chart.title && <div className="text-xs font-semibold text-foreground">{chart.title}</div>}
          {chart.description && (
            <div className="mt-0.5 text-[11px] text-muted-foreground">{chart.description}</div>
          )}
        </div>
      )}

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === "bar" ? (
            <BarChart data={[...chart.data]} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey={chart.xKey}
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              {chart.series.length > 1 && <Legend wrapperStyle={{ fontSize: "11px" }} />}
              {chart.series.map((s, idx) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  radius={[4, 4, 0, 0]}
                />
              ))}
            </BarChart>
          ) : chart.type === "line" ? (
            <LineChart data={[...chart.data]} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey={chart.xKey}
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              {chart.series.length > 1 && <Legend wrapperStyle={{ fontSize: "11px" }} />}
              {chart.series.map((s, idx) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </LineChart>
          ) : chart.type === "area" ? (
            <AreaChart data={[...chart.data]} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey={chart.xKey}
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              {chart.series.length > 1 && <Legend wrapperStyle={{ fontSize: "11px" }} />}
              {chart.series.map((s, idx) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
              ))}
            </AreaChart>
          ) : (
            <PieChart>
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: "11px" }} />
              <Pie
                data={[...chart.data]}
                dataKey={chart.series[0]?.key ?? "value"}
                nameKey={chart.xKey}
                innerRadius={44}
                outerRadius={76}
                paddingAngle={3}
              >
                {chart.data.map((entry, idx) => (
                  <Cell
                    key={`${String(entry[chart.xKey] ?? idx)}`}
                    fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  />
                ))}
              </Pie>
            </PieChart>
          )}
        </ResponsiveContainer>
      </div>
    </motion.div>
  )
}

export function ChartBlockRenderer({ spec }: { readonly spec: ChartBlockSpec }): React.ReactElement {
  return (
    <div
      className={
        spec.charts.length > 1 ? "my-3 grid gap-3 md:grid-cols-2" : "my-3 grid grid-cols-1 gap-3"
      }
    >
      {spec.charts.map((chart, idx) => (
        <SingleChartCard key={`${idx}-${chart.title ?? chart.type}`} chart={chart} />
      ))}
    </div>
  )
}

export function MetricsBlockRenderer({
  spec,
}: {
  readonly spec: MetricsBlockSpec
}): React.ReactElement {
  return (
    <div className="my-3 flex flex-col gap-2">
      {spec.title && <div className="text-xs font-semibold text-foreground">{spec.title}</div>}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {spec.items.map((item, idx) => (
          <motion.div
            key={`${idx}-${item.label}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: idx * 0.04, ease: "easeOut" }}
            className="flex flex-col gap-1 rounded-xl border border-border bg-card/80 p-3 text-start"
          >
            <div className="text-[11px] font-medium text-muted-foreground">{item.label}</div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-lg font-semibold tracking-tight text-foreground">
                {item.value}
              </span>
              {item.delta && (
                <span
                  className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-medium ${
                    item.trend === "up"
                      ? "text-success"
                      : item.trend === "down"
                        ? "text-destructive"
                        : "text-muted-foreground"
                  }`}
                >
                  {item.trend === "up" ? (
                    <TrendingUp className="h-3 w-3" />
                  ) : item.trend === "down" ? (
                    <TrendingDown className="h-3 w-3" />
                  ) : (
                    <Minus className="h-3 w-3" />
                  )}
                  {item.delta}
                </span>
              )}
            </div>
            {item.hint && <div className="text-[11px] text-muted-foreground/80">{item.hint}</div>}
          </motion.div>
        ))}
      </div>
    </div>
  )
}

export function MermaidBlockRenderer({ code }: { readonly code: string }): React.ReactElement {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, "")
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setFailed(false)
    void (async () => {
      try {
        const mermaidMod = await import("mermaid")
        const mermaid = mermaidMod.default
        mermaid.initialize({
          startOnLoad: false,
          theme: "dark",
          securityLevel: "strict",
          fontFamily: "var(--font-sans)",
        })
        const rendered = await mermaid.render(`mmd-${reactId}`, code)
        if (active) setSvg(rendered.svg)
      } catch {
        if (active) {
          setSvg(null)
          setFailed(true)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [code, reactId])

  if (failed || !svg) {
    return (
      <pre
        dir="ltr"
        className="my-2 overflow-x-auto rounded-md border border-border bg-background/80 p-3 font-mono text-xs leading-relaxed text-muted-foreground"
      >
        <code>{code}</code>
      </pre>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      dir="ltr"
      className="my-3 overflow-x-auto rounded-xl border border-border bg-card/80 p-4 [&_svg]:mx-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
