import { NextResponse, type NextRequest } from "next/server"
import {
  SESSION_COOKIE,
  verifyPayload,
  type SessionPayload,
} from "@/adapters/auth/session-cookie"

const PUBLIC_PREFIXES = [
  "/login",
  "/api/health",
  "/api/locale",
  "/api/auth/",
  "/api/webhooks/",
  "/_next/",
  "/favicon.ico",
]

export async function middleware(request: NextRequest): Promise<NextResponse> {
  if (process.env.AUTH_REQUIRED !== "true") {
    return NextResponse.next()
  }

  const { pathname } = request.nextUrl
  if (PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) {
    return NextResponse.next()
  }

  const secret = process.env.ENCRYPTION_KEY ?? ""
  const token = request.cookies.get(SESSION_COOKIE)?.value
  const session = secret.length >= 16 ? await verifyPayload<SessionPayload>(token, secret) : null

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 })
    }
    const loginUrl = new URL("/login", request.url)
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
}
