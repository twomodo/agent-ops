import { createHash, randomBytes } from "node:crypto"
import type { RoleKind } from "@/core/domain/types"
import type { AuthPort, AuthSession } from "@/core/ports"
import {
  hasMinimumRole,
  parseCookieHeader,
  SESSION_COOKIE,
  verifyPayload,
  type SessionPayload,
} from "./session-cookie"

export interface OidcProviderConfig {
  readonly issuerUrl: string
  readonly clientId: string
  readonly clientSecret: string
}

export interface OidcDiscoveryDocument {
  readonly authorization_endpoint: string
  readonly token_endpoint: string
  readonly userinfo_endpoint?: string
  readonly end_session_endpoint?: string
}

export interface OidcUserProfile {
  readonly email: string
  readonly name: string
  readonly avatarUrl: string | null
}

type FetchFn = typeof fetch

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function generatePkce(): {
  readonly state: string
  readonly codeVerifier: string
  readonly codeChallenge: string
} {
  const state = base64Url(randomBytes(24))
  const codeVerifier = base64Url(randomBytes(32))
  const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest())
  return { state, codeVerifier, codeChallenge }
}

export async function discoverOidc(
  issuerUrl: string,
  fetchFn: FetchFn = fetch,
): Promise<OidcDiscoveryDocument> {
  const url = `${issuerUrl.replace(/\/+$/, "")}/.well-known/openid-configuration`
  const res = await fetchFn(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status}) at ${url}`)
  }
  const doc = (await res.json()) as Partial<OidcDiscoveryDocument>
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error("OIDC discovery document missing authorization_endpoint or token_endpoint")
  }
  return {
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    userinfo_endpoint: doc.userinfo_endpoint,
    end_session_endpoint: doc.end_session_endpoint,
  }
}

export function buildAuthorizationUrl(input: {
  readonly authorizationEndpoint: string
  readonly clientId: string
  readonly redirectUri: string
  readonly state: string
  readonly codeChallenge: string
}): string {
  const url = new URL(input.authorizationEndpoint)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", input.clientId)
  url.searchParams.set("redirect_uri", input.redirectUri)
  url.searchParams.set("scope", "openid profile email")
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

export async function exchangeCodeForUser(
  input: {
    readonly config: OidcProviderConfig
    readonly discovery: OidcDiscoveryDocument
    readonly code: string
    readonly codeVerifier: string
    readonly redirectUri: string
  },
  fetchFn: FetchFn = fetch,
): Promise<OidcUserProfile> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.config.clientId,
    client_secret: input.config.clientSecret,
    code_verifier: input.codeVerifier,
  })

  const tokenRes = await fetchFn(input.discovery.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  })
  if (!tokenRes.ok) {
    throw new Error(`OIDC token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`)
  }

  const tokens = (await tokenRes.json()) as {
    access_token?: string
    id_token?: string
  }

  let claims: Record<string, unknown> = {}
  if (input.discovery.userinfo_endpoint && tokens.access_token) {
    const userRes = await fetchFn(input.discovery.userinfo_endpoint, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    })
    if (userRes.ok) {
      claims = (await userRes.json()) as Record<string, unknown>
    }
  }

  if (!claims.email && tokens.id_token) {
    const payloadPart = tokens.id_token.split(".")[1]
    if (payloadPart) {
      const normalized = payloadPart.replace(/-/g, "+").replace(/_/g, "/")
      const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4)
      claims = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>
    }
  }

  const email = typeof claims.email === "string" ? claims.email : ""
  const preferred =
    typeof claims.preferred_username === "string" ? claims.preferred_username : ""
  const name =
    typeof claims.name === "string" && claims.name.trim()
      ? claims.name.trim()
      : preferred || email.split("@")[0] || "AgentOps User"

  if (!email) {
    throw new Error("OIDC identity provider did not return an email claim")
  }

  return {
    email,
    name,
    avatarUrl: typeof claims.picture === "string" ? claims.picture : null,
  }
}

export class OidcAuthAdapter implements AuthPort {
  constructor(private readonly sessionSecret: string) {}

  async getSession(headers: Headers): Promise<AuthSession | null> {
    const token = parseCookieHeader(headers.get("cookie"), SESSION_COOKIE)
    const payload = await verifyPayload<SessionPayload>(token, this.sessionSecret)
    if (!payload) return null
    return {
      userId: payload.userId,
      organizationId: payload.organizationId,
      role: payload.role,
    }
  }

  hasRole(session: AuthSession, minimumRole: RoleKind): boolean {
    return hasMinimumRole(session.role, minimumRole)
  }
}
