import type { RoleKind } from "@/core/domain/types"
import type { AuthSession } from "@/core/ports"
import { OidcAuthAdapter } from "./oidc"

export type RbacCheckResult =
  | { readonly ok: true; readonly session: AuthSession | null }
  | { readonly ok: false; readonly status: 401 | 403; readonly error: string }

export async function enforceRole(
  headers: Headers,
  minimumRole: RoleKind,
  authRequired = process.env.AUTH_REQUIRED === "true",
): Promise<RbacCheckResult> {
  if (!authRequired) {
    return { ok: true, session: null }
  }

  const secret = process.env.ENCRYPTION_KEY ?? "dev-change-me-32-byte-secret-key"
  const auth = new OidcAuthAdapter(secret)
  const session = await auth.getSession(headers)

  if (!session) {
    return { ok: false, status: 401, error: "Authentication required" }
  }
  if (!auth.hasRole(session, minimumRole)) {
    return {
      ok: false,
      status: 403,
      error: `Insufficient role: requires ${minimumRole}, current role is ${session.role}`,
    }
  }
  return { ok: true, session }
}
