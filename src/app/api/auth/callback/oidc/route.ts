import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { discoverOidc, exchangeCodeForUser } from "@/adapters/auth/oidc"
import {
  getRequestOrigin,
  getSessionSecret,
  resolveActiveOidcConfig,
} from "@/adapters/auth/resolve-oidc"
import {
  OIDC_TX_COOKIE,
  parseCookieHeader,
  SESSION_COOKIE,
  signPayload,
  verifyPayload,
  type OidcTransactionPayload,
  type SessionPayload,
} from "@/adapters/auth/session-cookie"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { auditLogs, memberships, users } from "@/adapters/persistence/postgres/schema"
import type { RoleKind } from "@/core/domain/types"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<NextResponse> {
  const origin = getRequestOrigin(request)
  const url = new URL(request.url)
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  const oauthError = url.searchParams.get("error")

  if (oauthError) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(oauthError)}`)
  }
  if (!code || !state) {
    return NextResponse.redirect(`${origin}/login?error=missing_code_or_state`)
  }

  const secret = getSessionSecret()
  const rawTx = parseCookieHeader(request.headers.get("cookie"), OIDC_TX_COOKIE)
  const tx = await verifyPayload<OidcTransactionPayload>(rawTx, secret)
  if (!tx || tx.state !== state) {
    return NextResponse.redirect(`${origin}/login?error=invalid_state`)
  }

  const config = await resolveActiveOidcConfig()
  if (!config) {
    return NextResponse.redirect(`${origin}/login?error=oidc_not_configured`)
  }

  try {
    const discovery = await discoverOidc(config.issuerUrl)
    const profile = await exchangeCodeForUser({
      config,
      discovery,
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri: tx.redirectUri,
    })

    const org = await ensureDefaultOrganization()
    const db = getDb()

    let [user] = await db.select().from(users).where(eq(users.email, profile.email)).limit(1)
    if (!user) {
      ;[user] = await db
        .insert(users)
        .values({
          email: profile.email,
          name: profile.name,
          avatarUrl: profile.avatarUrl,
        })
        .returning()
    }
    if (!user) throw new Error("Failed to provision user record")

    let [membership] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, org.id), eq(memberships.userId, user.id)))
      .limit(1)

    if (!membership) {
      const existingMembers = await db
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.organizationId, org.id))
        .limit(1)

      const assignedRole: RoleKind = existingMembers.length === 0 ? "owner" : "member"
      ;[membership] = await db
        .insert(memberships)
        .values({
          organizationId: org.id,
          userId: user.id,
          role: assignedRole,
        })
        .returning()
    }

    const role = (membership?.role ?? "member") as RoleKind

    await db.insert(auditLogs).values({
      organizationId: org.id,
      actorUserId: user.id,
      action: "user.login",
      targetType: "user",
      targetId: user.id,
      metadataJson: { email: user.email, provider: "oidc" },
    })

    const sessionToken = await signPayload<SessionPayload>(
      {
        userId: user.id,
        organizationId: org.id,
        email: user.email,
        name: user.name,
        role,
        exp: Date.now() + 7 * 24 * 60 * 60_000,
      },
      secret,
    )

    const response = NextResponse.redirect(`${origin}/`)
    response.cookies.set(SESSION_COOKIE, sessionToken, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      maxAge: 7 * 24 * 60 * 60,
    })
    response.cookies.delete(OIDC_TX_COOKIE)
    return response
  } catch (error) {
    const reason = error instanceof Error ? encodeURIComponent(error.message) : "callback_failed"
    return NextResponse.redirect(`${origin}/login?error=${reason}`)
  }
}
