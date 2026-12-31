export type ChartKind = "bar" | "line" | "area" | "pie"

export interface ChartSeriesSpec {
  readonly key: string
  readonly label: string
}

export interface SingleChartSpec {
  readonly type: ChartKind
  readonly title?: string
  readonly description?: string
  readonly xKey: string
  readonly series: ReadonlyArray<ChartSeriesSpec>
  readonly data: ReadonlyArray<Record<string, string | number>>
}

export interface ChartBlockSpec {
  readonly charts: ReadonlyArray<SingleChartSpec>
}

export interface MetricCardSpec {
  readonly label: string
  readonly value: string
  readonly delta?: string
  readonly trend?: "up" | "down" | "neutral"
  readonly hint?: string
}

export interface MetricsBlockSpec {
  readonly title?: string
  readonly items: ReadonlyArray<MetricCardSpec>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function normalizeChart(raw: unknown): SingleChartSpec | null {
  if (!isRecord(raw)) return null
  const rawType = typeof raw.type === "string" ? raw.type.toLowerCase() : "bar"
  const type: ChartKind =
    rawType === "bar" || rawType === "line" || rawType === "area" || rawType === "pie"
      ? rawType
      : "bar"

  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : undefined
  const description =
    typeof raw.description === "string" && raw.description.trim()
      ? raw.description.trim()
      : undefined

  // Support column-oriented Chart.js / ApexCharts style:
  // { labels: ["A", "B"], series: [{ name: "Target", data: [1, 2] }] } or datasets: [...]
  const rawLabels = Array.isArray(raw.labels)
    ? raw.labels
    : Array.isArray(raw.categories)
      ? raw.categories
      : null
  const rawColumnSeries = Array.isArray(raw.series)
    ? raw.series
    : Array.isArray(raw.datasets)
      ? raw.datasets
      : null

  if (
    rawLabels &&
    rawLabels.length > 0 &&
    rawColumnSeries &&
    rawColumnSeries.some((s) => isRecord(s) && Array.isArray(s.data))
  ) {
    const seriesSpecs: ChartSeriesSpec[] = []
    const seriesArrays: Array<{ key: string; values: unknown[] }> = []

    rawColumnSeries.forEach((entry, idx) => {
      if (!isRecord(entry) || !Array.isArray(entry.data)) return
      const label =
        (typeof entry.name === "string" && entry.name.trim()) ||
        (typeof entry.label === "string" && entry.label.trim()) ||
        `Series ${idx + 1}`
      const key =
        typeof entry.key === "string" && entry.key.trim() ? entry.key.trim() : label
      seriesSpecs.push({ key, label })
      seriesArrays.push({ key, values: entry.data })
    })

    if (seriesSpecs.length > 0) {
      const cleanData: Array<Record<string, string | number>> = rawLabels.map((lbl, idx) => {
        const row: Record<string, string | number> = { name: String(lbl) }
        for (const s of seriesArrays) {
          const val = s.values[idx]
          if (typeof val === "number" && Number.isFinite(val)) {
            row[s.key] = val
          }
        }
        return row
      })
      return { type, title, description, xKey: "name", series: seriesSpecs, data: cleanData }
    }
  }

  // Support row-oriented Recharts style: { data: [{ role: "coder", runs: 8 }] }
  if (!Array.isArray(raw.data) || raw.data.length === 0) return null

  const cleanData: Array<Record<string, string | number>> = []
  for (const row of raw.data) {
    if (!isRecord(row)) continue
    const cleanRow: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) {
        cleanRow[k] = v
      }
    }
    if (Object.keys(cleanRow).length > 0) cleanData.push(cleanRow)
  }
  if (cleanData.length === 0) return null

  const firstRow = cleanData[0]!
  const keys = Object.keys(firstRow)

  const xKey =
    typeof raw.xKey === "string" && raw.xKey.trim()
      ? raw.xKey.trim()
      : (keys.find((k) => typeof firstRow[k] === "string") ?? keys[0] ?? "name")

  let series: ChartSeriesSpec[] = []
  if (Array.isArray(raw.series)) {
    for (const entry of raw.series) {
      if (typeof entry === "string" && entry.trim()) {
        series.push({ key: entry.trim(), label: entry.trim() })
      } else if (isRecord(entry) && typeof entry.key === "string" && entry.key.trim()) {
        const key = entry.key.trim()
        const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : key
        series.push({ key, label })
      }
    }
  }
  if (series.length === 0) {
    series = keys
      .filter((k) => k !== xKey && typeof firstRow[k] === "number")
      .map((k) => ({ key: k, label: k }))
  }
  if (series.length === 0) return null

  return { type, title, description, xKey, series, data: cleanData }
}

/**
 * Parses a fenced ```chart JSON block into one or more validated chart specs.
 * Supports either a single chart object, an array of charts, or `{ charts: [...] }`.
 * Returns null cleanly when JSON is invalid or still streaming.
 */
export function parseChartBlock(raw: string): ChartBlockSpec | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    const candidates: unknown[] = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.charts)
        ? parsed.charts
        : [parsed]

    const charts = candidates
      .map((c) => normalizeChart(c))
      .filter((c): c is SingleChartSpec => c !== null)

    return charts.length > 0 ? { charts } : null
  } catch {
    return null
  }
}

/**
 * Parses a fenced ```metrics or ```kpi JSON block into side-by-side KPI cards.
 * Supports `{ title?, items: [...] }` or a bare array of KPI objects.
 */
export function parseMetricsBlock(raw: string): MetricsBlockSpec | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    const title =
      isRecord(parsed) && typeof parsed.title === "string" && parsed.title.trim()
        ? parsed.title.trim()
        : undefined
    const rawItems = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed)
        ? (Array.isArray(parsed.items)
            ? parsed.items
            : Array.isArray(parsed.cards)
              ? parsed.cards
              : Array.isArray(parsed.metrics)
                ? parsed.metrics
                : Array.isArray(parsed.kpis)
                  ? parsed.kpis
                  : Array.isArray(parsed.data)
                    ? parsed.data
                    : [])
        : []

    const items: MetricCardSpec[] = []
    for (const entry of rawItems) {
      if (!isRecord(entry)) continue
      const labelCandidate =
        (typeof entry.label === "string" && entry.label.trim()) ||
        (typeof entry.title === "string" && entry.title.trim()) ||
        (typeof entry.name === "string" && entry.name.trim()) ||
        ""
      if (!labelCandidate) continue

      const rawValue =
        entry.value ?? entry.target ?? entry.count ?? entry.amount ?? entry.metric ?? entry.total
      const value =
        typeof rawValue === "string"
          ? rawValue.trim()
          : typeof rawValue === "number" && Number.isFinite(rawValue)
            ? String(rawValue)
            : ""
      if (!value) continue

      const rawTrend = typeof entry.trend === "string" ? entry.trend.toLowerCase() : undefined
      const rawDelta =
        typeof entry.delta === "string"
          ? entry.delta.trim()
          : typeof entry.change === "string"
            ? entry.change.trim()
            : undefined
      const trend: MetricCardSpec["trend"] =
        rawTrend === "up" || rawTrend === "down" || rawTrend === "neutral"
          ? rawTrend
          : rawDelta
            ? rawDelta.startsWith("+")
              ? "up"
              : rawDelta.startsWith("-")
                ? "down"
                : "neutral"
            : undefined

      const hint =
        (typeof entry.hint === "string" && entry.hint.trim()) ||
        (typeof entry.subtitle === "string" && entry.subtitle.trim()) ||
        (typeof entry.description === "string" && entry.description.trim()) ||
        undefined

      items.push({
        label: labelCandidate,
        value,
        delta: rawDelta,
        trend,
        hint,
      })
    }

    return items.length > 0 ? { title, items } : null
  } catch {
    return null
  }
}
