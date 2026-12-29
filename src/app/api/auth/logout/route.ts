import { NextResponse } from "next/server"
import { getRequestOrigin } from "@/adapters/auth/resolve-oidc"
import { OIDC_TX_COOKIE, SESSION_COOKIE } from "@/adapters/auth/session-cookie"

export const dynamic = "force-dynamic"

export async function POST(): Promise<NextResponse> {
  const response = NextResponse.json({ ok: true })
  response.cookies.delete(SESSION_COOKIE)
  response.cookies.delete(OIDC_TX_COOKIE)
  return response
}

export async function GET(request: Request): Promise<NextResponse> {
  const origin = getRequestOrigin(request)
  const response = NextResponse.redirect(`${origin}/login`)
  response.cookies.delete(SESSION_COOKIE)
  response.cookies.delete(OIDC_TX_COOKIE)
  return response
}
