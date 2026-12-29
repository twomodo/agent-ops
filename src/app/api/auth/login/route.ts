import { NextResponse } from "next/server"
import { buildAuthorizationUrl, discoverOidc, generatePkce } from "@/adapters/auth/oidc"
import {
  getRequestOrigin,
  getSessionSecret,
  resolveActiveOidcConfig,
} from "@/adapters/auth/resolve-oidc"
import {
  OIDC_TX_COOKIE,
  signPayload,
  type OidcTransactionPayload,
} from "@/adapters/auth/session-cookie"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<NextResponse> {
  const origin = getRequestOrigin(request)
  const config = await resolveActiveOidcConfig()
  if (!config) {
    return NextResponse.redirect(`${origin}/login?error=oidc_not_configured`)
  }

  try {
    const discovery = await discoverOidc(config.issuerUrl)
    const pkce = generatePkce()
    const redirectUri = `${origin}/api/auth/callback/oidc`
    const authUrl = buildAuthorizationUrl({
      authorizationEndpoint: discovery.authorization_endpoint,
      clientId: config.clientId,
      redirectUri,
      state: pkce.state,
      codeChallenge: pkce.codeChallenge,
    })

    const txToken = await signPayload<OidcTransactionPayload>(
      {
        state: pkce.state,
        codeVerifier: pkce.codeVerifier,
        redirectUri,
        exp: Date.now() + 10 * 60_000,
      },
      getSessionSecret(),
    )

    const response = NextResponse.redirect(authUrl)
    response.cookies.set(OIDC_TX_COOKIE, txToken, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      maxAge: 600,
    })
    return response
  } catch (error) {
    const reason = error instanceof Error ? encodeURIComponent(error.message) : "oidc_error"
    return NextResponse.redirect(`${origin}/login?error=${reason}`)
  }
}
