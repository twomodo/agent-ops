import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { OidcAuthAdapter } from "@/adapters/auth/oidc"
import { getDb } from "@/adapters/persistence/postgres/client"
import { users } from "@/adapters/persistence/postgres/schema"
import { isValidLocale, LOCALE_COOKIE } from "@/i18n/config"

const bodySchema = z.object({
  locale: z.string(),
})

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success || !isValidLocale(parsed.data.locale)) {
    return NextResponse.json({ error: "Invalid locale" }, { status: 400 })
  }

  const secret = process.env.ENCRYPTION_KEY
  if (secret && secret.length >= 16) {
    const session = await new OidcAuthAdapter(secret).getSession(request.headers).catch(() => null)
    if (session?.userId) {
      await getDb()
        .update(users)
        .set({ locale: parsed.data.locale })
        .where(eq(users.id, session.userId))
        .catch(() => {})
    }
  }

  const response = NextResponse.json({ ok: true, locale: parsed.data.locale })
  response.cookies.set(LOCALE_COOKIE, parsed.data.locale, {
    path: "/",
    httpOnly: false,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  })
  return response
}
