import "@fontsource/inter/400.css"
import "@fontsource/inter/500.css"
import "@fontsource/inter/600.css"
import "@fontsource/jetbrains-mono/400.css"
import "@fontsource/jetbrains-mono/500.css"
import "@fontsource/vazirmatn/400.css"
import "@fontsource/vazirmatn/500.css"
import "@fontsource/vazirmatn/600.css"
import type { Metadata } from "next"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { AppShell } from "@/components/layout/app-shell"
import { DirectionWrapper } from "@/components/layout/direction-wrapper"
import { defaultLocale, getDirection, isValidLocale } from "@/i18n/config"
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
  const activeSansFont = locale === "fa" ? '"Vazirmatn"' : '"Inter"'

  return (
    <html
      lang={locale}
      dir={dir}
      style={{ ["--font-sans-active" as string]: activeSansFont }}
    >
      <body className="min-h-screen bg-background text-foreground antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <DirectionWrapper dir={dir}>
            <AppShell currentLocale={locale}>{children}</AppShell>
          </DirectionWrapper>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
