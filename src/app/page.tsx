import { getLocale, getTranslations } from "next-intl/server"
import { defaultLocale, isValidLocale } from "@/i18n/config"
import { LocaleSwitcher } from "./components/locale-switcher"

export default async function HomePage() {
  const tApp = await getTranslations("app")
  const tHome = await getTranslations("home")
  const rawLocale = await getLocale()
  const currentLocale = isValidLocale(rawLocale) ? rawLocale : defaultLocale

  const cards = [
    { title: tHome("cards.runtimesTitle"), body: tHome("cards.runtimesBody") },
    { title: tHome("cards.providersTitle"), body: tHome("cards.providersBody") },
    { title: tHome("cards.ingressTitle"), body: tHome("cards.ingressBody") },
    { title: tHome("cards.observabilityTitle"), body: tHome("cards.observabilityBody") },
  ]

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-6">
        <div className="text-start">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-white">{tApp("name")}</h1>
            <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
              {tApp("phaseBadge")}
            </span>
          </div>
          <p className="mt-1 text-sm text-zinc-400">{tApp("tagline")}</p>
        </div>
        <LocaleSwitcher currentLocale={currentLocale} />
      </header>

      <section className="text-start">
        <h2 className="text-xl font-medium text-zinc-100">{tHome("heading")}</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-400">{tHome("subtitle")}</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {cards.map((card) => (
          <article
            key={card.title}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 text-start"
          >
            <h3 className="text-base font-medium text-zinc-100">{card.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">{card.body}</p>
          </article>
        ))}
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/40 px-5 py-4 text-sm text-zinc-400">
        <span>{tHome("healthTitle")}</span>
        <span className="font-mono text-xs text-emerald-400">
          {tHome("healthEndpointLabel")}: GET /api/health
        </span>
      </footer>
    </main>
  )
}
