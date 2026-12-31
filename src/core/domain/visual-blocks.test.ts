import assert from "node:assert/strict"
import test from "node:test"
import { parseChartBlock, parseMetricsBlock } from "./visual-blocks"

test("parseChartBlock parses single chart and auto-infers xKey and numeric series", () => {
  const block = parseChartBlock(
    JSON.stringify({
      type: "bar",
      title: "Runs by Role",
      data: [
        { role: "planner", runs: 12, failures: 1 },
        { role: "coder", runs: 8, failures: 0 },
      ],
    }),
  )

  assert.ok(block)
  assert.equal(block.charts.length, 1)
  assert.equal(block.charts[0]?.type, "bar")
  assert.equal(block.charts[0]?.xKey, "role")
  assert.deepEqual(block.charts[0]?.series, [
    { key: "runs", label: "runs" },
    { key: "failures", label: "failures" },
  ])
})

test("parseChartBlock parses multi-chart side-by-side layout and rejects invalid JSON safely", () => {
  const multi = parseChartBlock(
    JSON.stringify({
      charts: [
        { type: "line", title: "Latency", data: [{ day: "Mon", ms: 420 }] },
        { type: "pie", title: "Share", data: [{ name: "OpenCode", value: 70 }] },
      ],
    }),
  )

  assert.ok(multi)
  assert.equal(multi.charts.length, 2)
  assert.equal(multi.charts[1]?.type, "pie")

  assert.equal(parseChartBlock("{ invalid json"), null)
  assert.equal(parseChartBlock(JSON.stringify({ type: "bar", data: [] })), null)
})

test("parseMetricsBlock parses side-by-side KPI cards and infers trend from delta", () => {
  const metrics = parseMetricsBlock(
    JSON.stringify({
      title: "Weekly Agent KPIs",
      items: [
        { label: "Success Rate", value: "94.2%", delta: "+4.1%", hint: "vs last week" },
        { label: "Avg Duration", value: "2.4m", delta: "-18%" },
      ],
    }),
  )

  assert.ok(metrics)
  assert.equal(metrics.title, "Weekly Agent KPIs")
  assert.equal(metrics.items.length, 2)
  assert.equal(metrics.items[0]?.trend, "up")
  assert.equal(metrics.items[1]?.trend, "down")
  assert.equal(parseMetricsBlock("not-json"), null)
})

test("parseChartBlock and parseMetricsBlock accept Chart.js labels/series and cards/target variants", () => {
  const chart = parseChartBlock(
    JSON.stringify({
      layout: "side-by-side",
      charts: [
        {
          type: "bar",
          title: "Targets",
          labels: ["Runs", "Bullets"],
          series: [{ name: "Target", data: [1, 3] }],
        },
      ],
    }),
  )
  assert.ok(chart)
  assert.equal(chart.charts.length, 1)
  assert.deepEqual(chart.charts[0]?.data, [
    { name: "Runs", Target: 1 },
    { name: "Bullets", Target: 3 },
  ])

  const metrics = parseMetricsBlock(
    JSON.stringify({
      title: "Smoke-test targets",
      cards: [{ label: "Autonomous runs", target: 1 }],
    }),
  )
  assert.ok(metrics)
  assert.equal(metrics.items[0]?.value, "1")
})
