import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { test } from "node:test"
import { createScheduler, validSignature } from "./trigger.mjs"

const sign = (secret, body) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

test("accepts only a signature made with the secret over the exact body", () => {
  const body = Buffer.from('{"action":"labeled"}')
  assert.equal(validSignature("s3cret", body, sign("s3cret", body)), true)
  assert.equal(validSignature("s3cret", body, sign("other", body)), false)
  assert.equal(validSignature("s3cret", Buffer.from("{}"), sign("s3cret", body)), false)
  assert.equal(validSignature("s3cret", body, undefined), false)
  assert.equal(validSignature("s3cret", body, "sha256=short"), false)
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test("a burst of events runs one pass", async () => {
  let passes = 0
  const scheduler = createScheduler(async () => passes++, { delayMs: 20 })
  for (let i = 0; i < 5; i++) scheduler.schedule()
  await sleep(80)
  assert.equal(passes, 1)
})

test("events during a pass run exactly one more pass afterwards, never two at once", async () => {
  let passes = 0
  let concurrent = 0
  let maxConcurrent = 0
  const scheduler = createScheduler(
    async () => {
      passes++
      maxConcurrent = Math.max(maxConcurrent, ++concurrent)
      await sleep(60)
      concurrent--
    },
    { delayMs: 10 },
  )
  scheduler.schedule()
  await sleep(30)
  scheduler.schedule()
  scheduler.schedule()
  await sleep(40)
  scheduler.schedule()
  await sleep(200)
  assert.equal(passes, 2)
  assert.equal(maxConcurrent, 1)
})
