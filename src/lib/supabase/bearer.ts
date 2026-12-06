const PUBLIC_API_KEY_PREFIX = 'wacrm_live_'

/**
 * Extract a Supabase Bearer JWT from an `Authorization` header.
 *
 * Returns `null` when absent, malformed, or carrying a `wacrm_live_`
 * public API key (which authenticates via `requireApiKey` on `/api/v1/**`).
 */
export function extractSupabaseBearerToken(
  authorizationHeader: string | null,
): string | null {
  if (!authorizationHeader) return null
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(authorizationHeader)
  if (!match) return null
  const token = match[1]
  if (!token || token.startsWith(PUBLIC_API_KEY_PREFIX)) return null
  return token
}
