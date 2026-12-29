import assert from "node:assert/strict"
import test from "node:test"
import {
  buildAuthorizationUrl,
  discoverOidc,
  exchangeCodeForUser,
  generatePkce,
  OidcAuthAdapter,
} from "./oidc"
import {
  hasMinimumRole,
  SESSION_COOKIE,
  signPayload,
  verifyPayload,
  type SessionPayload,
} from "./session-cookie"

const SECRET = "test-session-secret-key-at-least-32-chars"

test("Session cookie signs, verifies, and rejects tampered or expired tokens", async () => {
  const payload: SessionPayload = {
    userId: "u1",
    organizationId: "org1",
    email: "owner@ritonhub.ir",
    name: "Owner",
    role: "owner",
    exp: Date.now() + 60_000,
  }
  const token = await signPayload(payload, SECRET)
  const verified = await verifyPayload<SessionPayload>(token, SECRET)
  assert.deepEqual(verified, payload)

  assert.equal(await verifyPayload(`${token}x`, SECRET), null)
  assert.equal(await verifyPayload(token, "wrong-secret-key-at-least-32-chars"), null)

  const expired = await signPayload({ ...payload, exp: Date.now() - 1_000 }, SECRET)
  assert.equal(await verifyPayload(expired, SECRET), null)
})

test("OidcAuthAdapter resolves session from Cookie header and checks RBAC roles", async () => {
  const token = await signPayload<SessionPayload>(
    {
      userId: "u2",
      organizationId: "org1",
      email: "dev@ritonhub.ir",
      name: "Dev",
      role: "admin",
      exp: Date.now() + 60_000,
    },
    SECRET,
  )
  const adapter = new OidcAuthAdapter(SECRET)
  const session = await adapter.getSession(new Headers({ cookie: `${SESSION_COOKIE}=${token}` }))
  assert.equal(session?.userId, "u2")
  assert.equal(adapter.hasRole(session!, "member"), true)
  assert.equal(adapter.hasRole(session!, "admin"), true)
  assert.equal(adapter.hasRole(session!, "owner"), false)
  assert.equal(hasMinimumRole("owner", "viewer"), true)
})

test("OIDC PKCE discovery, auth URL, and code exchange work end-to-end", async () => {
  const pkce = generatePkce()
  assert.ok(pkce.state.length > 10)
  assert.ok(pkce.codeChallenge.length > 20)

  const mockFetch = (async (input: string | URL) => {
    const url = String(input)
    if (url.endsWith("/.well-known/openid-configuration")) {
      return new Response(
        JSON.stringify({
          authorization_endpoint: "https://auth.ritonhub.ir/realms/main/protocol/openid-connect/auth",
          token_endpoint: "https://auth.ritonhub.ir/realms/main/protocol/openid-connect/token",
          userinfo_endpoint: "https://auth.ritonhub.ir/realms/main/protocol/openid-connect/userinfo",
        }),
        { status: 200 },
      )
    }
    if (url.endsWith("/token")) {
      return new Response(JSON.stringify({ access_token: "at-123" }), { status: 200 })
    }
    if (url.endsWith("/userinfo")) {
      return new Response(
        JSON.stringify({ email: "ali@ritonhub.ir", name: "Ali" }),
        { status: 200 },
      )
    }
    return new Response("not found", { status: 404 })
  }) as typeof fetch

  const discovery = await discoverOidc("https://auth.ritonhub.ir/realms/main", mockFetch)
  const authUrl = buildAuthorizationUrl({
    authorizationEndpoint: discovery.authorization_endpoint,
    clientId: "agent-ops",
    redirectUri: "https://agent-ops.ritonhub.ir/api/auth/callback/oidc",
    state: pkce.state,
    codeChallenge: pkce.codeChallenge,
  })
  assert.ok(authUrl.includes("code_challenge_method=S256"))

  const user = await exchangeCodeForUser(
    {
      config: {
        issuerUrl: "https://auth.ritonhub.ir/realms/main",
        clientId: "agent-ops",
        clientSecret: "secret",
      },
      discovery,
      code: "auth-code-1",
      codeVerifier: pkce.codeVerifier,
      redirectUri: "https://agent-ops.ritonhub.ir/api/auth/callback/oidc",
    },
    mockFetch,
  )
  assert.equal(user.email, "ali@ritonhub.ir")
  assert.equal(user.name, "Ali")
})
