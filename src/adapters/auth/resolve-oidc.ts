import { and, desc, eq } from "drizzle-orm"
import { ensureDefaultOrganization } from "@/adapters/persistence/postgres/bootstrap"
import { getDb } from "@/adapters/persistence/postgres/client"
import { ssoProviders } from "@/adapters/persistence/postgres/schema"
import { AesGcmSecretStore } from "@/adapters/secrets/aes-gcm"
import type { OidcProviderConfig } from "./oidc"

export function getSessionSecret(): string {
  const secret = process.env.ENCRYPTION_KEY
  if (!secret || secret.length < 16) {
    throw new Error("ENCRYPTION_KEY must be set (min 16 chars) for session signing")
  }
  return secret
}

export function isAuthRequired(): boolean {
  return process.env.AUTH_REQUIRED === "true"
}

export function getRequestOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https"
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`
  }
  const appUrl = process.env.APP_URL?.replace(/\/+$/, "")
  if (appUrl) return appUrl
  return new URL(request.url).origin
}

export async function resolveActiveOidcConfig(): Promise<OidcProviderConfig | null> {
  try {
    const org = await ensureDefaultOrganization()
    const db = getDb()
    const rows = await db
      .select()
      .from(ssoProviders)
      .where(
        and(
          eq(ssoProviders.organizationId, org.id),
          eq(ssoProviders.kind, "oidc"),
          eq(ssoProviders.enabled, true),
        ),
      )
      .orderBy(desc(ssoProviders.createdAt))
      .limit(1)

    const row = rows[0]
    if (row) {
      const store = new AesGcmSecretStore(getSessionSecret())
      const clientSecret = await store.decrypt(row.clientSecretEnc)
      return {
        issuerUrl: row.issuerUrl,
        clientId: row.clientId,
        clientSecret,
      }
    }
  } catch {
    // Fall back to environment bootstrap config if DB is unavailable or unseeded.
  }

  const issuerUrl = process.env.OIDC_ISSUER_URL?.trim()
  const clientId = process.env.OIDC_CLIENT_ID?.trim()
  const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim()
  if (issuerUrl && clientId && clientSecret) {
    return { issuerUrl, clientId, clientSecret }
  }

  return null
}
