import { NextResponse } from "next/server"
import {
  getSessionSecret,
  isAuthRequired,
  resolveActiveOidcConfig,
} from "@/adapters/auth/resolve-oidc"
import {
  parseCookieHeader,
  SESSION_COOKIE,
  verifyPayload,
  type SessionPayload,
} from "@/adapters/auth/session-cookie"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<NextResponse> {
  const authRequired = isAuthRequired()
  const oidcConfig = await resolveActiveOidcConfig()
  let user: Omit<SessionPayload, "exp"> | null = null

  try {
    const raw = parseCookieHeader(request.headers.get("cookie"), SESSION_COOKIE)
    const verified = await verifyPayload<SessionPayload>(raw, getSessionSecret())
    if (verified) {
      user = {
        userId: verified.userId,
        organizationId: verified.organizationId,
        email: verified.email,
        name: verified.name,
        role: verified.role,
      }
    }
  } catch {
    user = null
  }

  return NextResponse.json({
    authRequired,
    authenticated: Boolean(user),
    oidcConfigured: Boolean(oidcConfig),
    user,
  })
}
