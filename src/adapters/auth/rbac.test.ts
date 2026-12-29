import assert from "node:assert/strict"
import test from "node:test"
import { enforceRole } from "./rbac"
import { SESSION_COOKIE, signPayload } from "./session-cookie"

const SECRET = "test-secret-key-at-least-32-chars-long"

test("enforceRole allows bypass when authRequired is false and enforces RBAC when true", async () => {
  process.env.ENCRYPTION_KEY = SECRET

  const bypass = await enforceRole(new Headers(), "admin", false)
  assert.equal(bypass.ok, true)

  const unauth = await enforceRole(new Headers(), "member", true)
  assert.equal(unauth.ok, false)
  if (!unauth.ok) assert.equal(unauth.status, 401)

  const viewerToken = await signPayload(
    {
      userId: "u1",
      organizationId: "o1",
      email: "viewer@example.com",
      name: "Viewer",
      role: "viewer",
      exp: Date.now() + 3_600_000,
    },
    SECRET,
  )
  const viewerHeaders = new Headers({ cookie: `${SESSION_COOKIE}=${viewerToken}` })
  const forbidden = await enforceRole(viewerHeaders, "member", true)
  assert.equal(forbidden.ok, false)
  if (!forbidden.ok) assert.equal(forbidden.status, 403)

  const viewerRead = await enforceRole(viewerHeaders, "viewer", true)
  assert.equal(viewerRead.ok, true)

  const adminToken = await signPayload(
    {
      userId: "u2",
      organizationId: "o1",
      email: "admin@example.com",
      name: "Admin",
      role: "admin",
      exp: Date.now() + 3_600_000,
    },
    SECRET,
  )
  const adminHeaders = new Headers({ cookie: `${SESSION_COOKIE}=${adminToken}` })
  const allowed = await enforceRole(adminHeaders, "member", true)
  assert.equal(allowed.ok, true)
})
