import type { Metadata } from "next"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { getDirection, isValidLocale, defaultLocale } from "@/i18n/config"
import "./globals.css"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app")
  return {
    title: t("name"),
    description: t("tagline"),
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const rawLocale = await getLocale()
  const locale = isValidLocale(rawLocale) ? rawLocale : defaultLocale
  const dir = getDirection(locale)
  const messages = await getMessages()

  return (
    <html lang={locale} dir={dir}>
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
