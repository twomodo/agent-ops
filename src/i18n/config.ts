export const locales = ["en", "fa"] as const
export type Locale = (typeof locales)[number]

export const defaultLocale: Locale = "en"
export const LOCALE_COOKIE = "NEXT_LOCALE"

export function isValidLocale(value: string | undefined): value is Locale {
  return value !== undefined && (locales as readonly string[]).includes(value)
}

export function getDirection(locale: Locale): "ltr" | "rtl" {
  return locale === "fa" ? "rtl" : "ltr"
}
