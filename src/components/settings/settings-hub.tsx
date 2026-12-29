"use client"

import { Globe, KeyRound, Lock, Plus, Shield, ScrollText, Trash2, Users } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

interface TunnelRow {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly publicUrl: string | null
  readonly hasToken: boolean
}

interface SsoRow {
  readonly id: string
  readonly kind: string
  readonly issuerUrl: string
  readonly clientId: string
  readonly enabled: boolean
}

interface AuditRow {
  readonly id: string
  readonly action: string
  readonly targetType: string
  readonly createdAt: string
}

interface MemberRow {
  readonly membershipId: string
  readonly userId: string
  readonly email: string
  readonly name: string
  readonly locale: string
  readonly role: string
}

export function SettingsHub(): React.ReactElement {
  const t = useTranslations("settings")
  const [tunnels, setTunnels] = useState<TunnelRow[]>([])
  const [ssoList, setSsoList] = useState<SsoRow[]>([])
  const [members, setMembers] = useState<MemberRow[]>([])
  const [audit, setAudit] = useState<AuditRow[]>([])
  const [banner, setBanner] = useState<string | null>(null)

  const [tName, setTName] = useState("")
  const [tKind, setTKind] = useState("direct")
  const [tUrl, setTUrl] = useState("")
  const [tToken, setTToken] = useState("")
  const [tSaving, setTSaving] = useState(false)

  const [sKind, setSKind] = useState("oidc")
  const [sIssuer, setSIssuer] = useState("")
  const [sClientId, setSClientId] = useState("")
  const [sClientSecret, setSClientSecret] = useState("")
  const [sSaving, setSSaving] = useState(false)

  const loadAll = useCallback(async () => {
    const [tRes, sRes, mRes, aRes] = await Promise.all([
      fetch("/api/v1/tunnels", { cache: "no-store" }),
      fetch("/api/v1/sso", { cache: "no-store" }),
      fetch("/api/v1/members", { cache: "no-store" }),
      fetch("/api/v1/audit", { cache: "no-store" }),
    ])
    if (tRes.ok) setTunnels(((await tRes.json()) as { tunnels: TunnelRow[] }).tunnels)
    if (sRes.ok) setSsoList(((await sRes.json()) as { ssoProviders: SsoRow[] }).ssoProviders)
    if (mRes.ok) setMembers(((await mRes.json()) as { members: MemberRow[] }).members)
    if (aRes.ok) setAudit(((await aRes.json()) as { logs: AuditRow[] }).logs)
  }, [])

  async function updateMemberRole(membershipId: string, role: string) {
    setBanner(null)
    const res = await fetch("/api/v1/members", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ membershipId, role }),
    })
    if (!res.ok) {
      const json = (await res.json()) as { error?: string }
      setBanner(json.error ?? "Failed to update role")
      return
    }
    await loadAll()
  }

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  async function saveTunnel(e: React.FormEvent) {
    e.preventDefault()
    setTSaving(true)
    setBanner(null)
    try {
      const res = await fetch("/api/v1/tunnels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: tName,
          kind: tKind,
          publicUrl: tUrl || undefined,
          authToken: tToken || undefined,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setBanner(json.error ?? "Failed to save tunnel")
        return
      }
      setTName("")
      setTUrl("")
      setTToken("")
      await loadAll()
    } finally {
      setTSaving(false)
    }
  }

  async function saveSso(e: React.FormEvent) {
    e.preventDefault()
    setSSaving(true)
    setBanner(null)
    try {
      const res = await fetch("/api/v1/sso", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: sKind,
          issuerUrl: sIssuer,
          clientId: sClientId,
          clientSecret: sClientSecret,
        }),
      })
      const json = (await res.json()) as { discoveryStatus?: string; error?: string }
      if (!res.ok) {
        setBanner(json.error ?? "Failed to save SSO provider")
        return
      }
      setBanner(`SSO: ${json.discoveryStatus ?? "saved"}`)
      setSIssuer("")
      setSClientId("")
      setSClientSecret("")
      await loadAll()
    } finally {
      setSSaving(false)
    }
  }

  async function deleteItem(path: string) {
    await fetch(path, { method: "DELETE" })
    await loadAll()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="text-start">
        <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {banner && (
        <div className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm text-primary">
          {banner}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-primary" />
              {t("tunnelFormTitle")}
            </CardTitle>
            <CardDescription>{t("tunnelFormDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveTunnel} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="tName">{t("tunnelName")}</Label>
                  <Input
                    id="tName"
                    required
                    placeholder={t("tunnelNamePlaceholder")}
                    value={tName}
                    onChange={(e) => setTName(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="tKind">{t("tunnelKind")}</Label>
                  <Select
                    id="tKind"
                    value={tKind}
                    onChange={setTKind}
                    options={[
                      { value: "direct", label: "Direct URL (Coolify / Dokploy / K8s)" },
                      { value: "cloudflare", label: "Cloudflare Tunnel" },
                      { value: "ngrok", label: "ngrok" },
                      { value: "tailscale", label: "Tailscale" },
                    ]}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tUrl">{t("tunnelUrl")}</Label>
                <Input
                  id="tUrl"
                  placeholder={t("tunnelUrlPlaceholder")}
                  value={tUrl}
                  onChange={(e) => setTUrl(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tToken">{t("tunnelToken")}</Label>
                <Input
                  id="tToken"
                  type="password"
                  value={tToken}
                  onChange={(e) => setTToken(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={tSaving}>
                <Plus className="h-4 w-4" />
                {tSaving ? t("saving") : t("tunnelSubmit")}
              </Button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
              <div className="text-xs font-medium text-muted-foreground">
                {t("tunnelsListTitle")}
              </div>
              {tunnels.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("tunnelsEmpty")}</p>
              ) : (
                tunnels.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-foreground">{item.name}</div>
                      {item.publicUrl && (
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {item.publicUrl}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="default" className="font-mono">
                        {item.kind}
                      </Badge>
                      {item.hasToken && (
                        <Badge variant="success">
                          <Lock className="h-2.5 w-2.5" />
                        </Badge>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteItem(`/api/v1/tunnels/${item.id}`)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" />
              {t("ssoFormTitle")}
            </CardTitle>
            <CardDescription>{t("ssoFormDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveSso} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sKind">{t("ssoKind")}</Label>
                  <Select
                    id="sKind"
                    value={sKind}
                    onChange={setSKind}
                    options={[
                      { value: "oidc", label: "OIDC (Keycloak / Authentik / Okta)" },
                      { value: "oauth2", label: "OAuth 2.0" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sClientId">{t("ssoClientId")}</Label>
                  <Input
                    id="sClientId"
                    required
                    value={sClientId}
                    onChange={(e) => setSClientId(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sIssuer">{t("ssoIssuer")}</Label>
                <Input
                  id="sIssuer"
                  type="url"
                  required
                  placeholder={t("ssoIssuerPlaceholder")}
                  value={sIssuer}
                  onChange={(e) => setSIssuer(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sSecret">{t("ssoClientSecret")}</Label>
                <Input
                  id="sSecret"
                  type="password"
                  required
                  value={sClientSecret}
                  onChange={(e) => setSClientSecret(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={sSaving}>
                <KeyRound className="h-4 w-4" />
                {sSaving ? t("saving") : t("ssoSubmit")}
              </Button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
              <div className="text-xs font-medium text-muted-foreground">{t("ssoListTitle")}</div>
              {ssoList.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("ssoEmpty")}</p>
              ) : (
                ssoList.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-3 text-xs"
                  >
                    <div>
                      <div className="font-mono font-medium text-foreground">{s.clientId}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {s.issuerUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="success" className="font-mono">
                        {s.kind}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void deleteItem(`/api/v1/sso/${s.id}`)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            {t("membersTitle")}
          </CardTitle>
          <CardDescription>{t("membersDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          {members.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("membersEmpty")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {members.map((m) => (
                <div
                  key={m.membershipId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/50 px-3 py-2 text-xs"
                >
                  <div className="text-start">
                    <div className="font-medium text-foreground">{m.name}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{m.email}</div>
                  </div>
                  <div className="w-36">
                    <Select
                      compact
                      value={m.role}
                      onChange={(nextRole) => void updateMemberRole(m.membershipId, nextRole)}
                      options={[
                        { value: "owner", label: "owner" },
                        { value: "admin", label: "admin" },
                        { value: "member", label: "member" },
                        { value: "viewer", label: "viewer" },
                      ]}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="h-4 w-4 text-primary" />
            {t("auditTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {audit.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("auditEmpty")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {audit.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/50 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="font-mono">
                      {a.action}
                    </Badge>
                    <span className="font-mono text-muted-foreground">{a.targetType}</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {new Date(a.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
