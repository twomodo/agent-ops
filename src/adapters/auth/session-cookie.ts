import type { RoleKind } from "@/core/domain/types"

export const SESSION_COOKIE = "agentops_session"
export const OIDC_TX_COOKIE = "agentops_oidc_tx"

const ROLE_WEIGHT: Record<RoleKind, number> = {
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
}

export interface SessionPayload {
  readonly userId: string
  readonly organizationId: string
  readonly email: string
  readonly name: string
  readonly role: RoleKind
  readonly exp: number
}

export interface OidcTransactionPayload {
  readonly state: string
  readonly codeVerifier: string
  readonly redirectUri: string
  readonly exp: number
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromBase64Url(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/")
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 16) {
    throw new Error("ENCRYPTION_KEY must be at least 16 characters to sign sessions")
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  )
}

export async function signPayload<T extends { readonly exp: number }>(
  payload: T,
  secret: string,
): Promise<string> {
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const key = await importHmacKey(secret)
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded)),
  )
  return `${encoded}.${toBase64Url(sig)}`
}

export async function verifyPayload<T extends { readonly exp: number }>(
  token: string | undefined,
  secret: string,
): Promise<T | null> {
  if (!token) return null
  const parts = token.split(".")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null

  try {
    const key = await importHmacKey(secret)
    const sigBytes = fromBase64Url(parts[1])
    const sigBuffer = new ArrayBuffer(sigBytes.byteLength)
    new Uint8Array(sigBuffer).set(sigBytes)
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBuffer,
      new TextEncoder().encode(parts[0]),
    )
    if (!ok) return null

    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0]))) as T
    if (typeof decoded.exp !== "number" || Date.now() > decoded.exp) {
      return null
    }
    return decoded
  } catch {
    return null
  }
}

export function hasMinimumRole(actual: RoleKind, minimum: RoleKind): boolean {
  return ROLE_WEIGHT[actual] >= ROLE_WEIGHT[minimum]
}

export function parseCookieHeader(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=")
    if (k === name) return decodeURIComponent(rest.join("="))
  }
  return undefined
}
