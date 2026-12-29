import { KeyRound, ShieldCheck, Terminal } from "lucide-react"
import { getTranslations } from "next-intl/server"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

export const dynamic = "force-dynamic"

export default async function LoginPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly error?: string }>
}) {
  const tApp = await getTranslations("app")
  const tAuth = await getTranslations("auth")
  const params = await searchParams

  return (
    <div className="flex min-h-[75vh] items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Terminal className="h-5 w-5" />
          </div>
          <CardTitle className="mt-2 text-xl">{tApp("name")}</CardTitle>
          <CardDescription>{tAuth("subtitle")}</CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {params.error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {tAuth("errorPrefix")}: <span className="font-mono">{params.error}</span>
            </div>
          )}

          <Button asChild size="lg" className="w-full">
            <a href="/api/auth/login">
              <KeyRound className="h-4 w-4" />
              {tAuth("signInSso")}
            </a>
          </Button>

          <div className="flex items-center justify-center gap-2 pt-2 text-xs text-muted-foreground">
            <Badge variant="secondary">
              <ShieldCheck className="h-3 w-3" />
              {tAuth("oidcPkceBadge")}
            </Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
