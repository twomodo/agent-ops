import { cookies } from "next/headers"
import { getRequestConfig } from "next-intl/server"
import { defaultLocale, isValidLocale, LOCALE_COOKIE } from "./config"

export default getRequestConfig(async () => {
  const cookieStore = await cookies()
  const rawLocale = cookieStore.get(LOCALE_COOKIE)?.value
  const locale = isValidLocale(rawLocale) ? rawLocale : defaultLocale

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  }
})
