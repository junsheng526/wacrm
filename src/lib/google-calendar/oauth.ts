import crypto from 'node:crypto'

// ============================================================
// Google Calendar OAuth 2.0 helpers — pure fetch, zero extra SDK.
// Per-tenant credentials are passed explicitly from
// `google_calendar_config` (never read from process.env).
// ============================================================

export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
] as const

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo'
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

const STATE_TTL_MS = 10 * 60 * 1000 // 10 minutes

export interface GoogleOAuthCredentials {
  clientId: string
  clientSecret: string
}

export type GoogleOAuthReturnTo = 'settings' | 'bookings'

export interface GoogleTokenExchangeResult {
  accessToken: string
  refreshToken: string | null
  expiresInSeconds: number
}

export interface GoogleRefreshResult {
  ok: true
  accessToken: string
  expiresInSeconds: number
}

export interface GoogleRefreshFailure {
  ok: false
  invalidGrant: boolean
  error: string
}

export interface SignedStatePayload {
  accountId: string
  userId: string
  returnTo?: GoogleOAuthReturnTo
  nonce: string
  exp: number
}

export class GoogleOAuthConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GoogleOAuthConfigError'
  }
}

export function normalizeReturnTo(
  value: string | null | undefined,
): GoogleOAuthReturnTo {
  return value === 'settings' ? 'settings' : 'bookings'
}

function getSigningSecret(): Buffer {
  const key = process.env.ENCRYPTION_KEY
  if (!key || key.trim().length < 16) {
    throw new GoogleOAuthConfigError('ENCRYPTION_KEY is not configured')
  }
  return crypto.createHash('sha256').update(`gcal-oauth-state:${key}`).digest()
}

function sanitizeHostHeader(raw: string | null): string | null {
  const first = raw?.split(',')[0]?.trim()
  if (!first || /[\s/\\@?#]/.test(first)) return null
  return first
}

function sanitizeProtoHeader(raw: string | null): 'http' | 'https' {
  const first = raw?.split(',')[0]?.trim().toLowerCase()
  return first === 'http' ? 'http' : 'https'
}

export function resolveAppUrl(requestOrOrigin?: Request | string): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) {
    return configured.replace(/\/+$/, '')
  }

  if (requestOrOrigin && typeof requestOrOrigin !== 'string') {
    const forwardedHost = sanitizeHostHeader(
      requestOrOrigin.headers.get('x-forwarded-host'),
    )
    if (forwardedHost) {
      const proto = sanitizeProtoHeader(
        requestOrOrigin.headers.get('x-forwarded-proto'),
      )
      return `${proto}://${forwardedHost}`
    }

    const host = sanitizeHostHeader(requestOrOrigin.headers.get('host'))
    if (host) {
      const reqProto = new URL(requestOrOrigin.url).protocol.replace(':', '')
      const proto = reqProto === 'http' ? 'http' : 'https'
      return `${proto}://${host}`
    }

    return new URL(requestOrOrigin.url).origin.replace(/\/+$/, '')
  }

  const origin = requestOrOrigin?.trim() || 'http://localhost:3000'
  return origin.replace(/\/+$/, '')
}

export function resolveRedirectUri(requestOrOrigin?: Request | string): string {
  const appUrl = resolveAppUrl(requestOrOrigin)
  return `${appUrl}/api/integrations/google-calendar/callback`
}

/**
 * Create a short-lived HMAC-SHA256 signed state token for CSRF protection
 * on the Google OAuth flow.
 */
export function createSignedOAuthState(input: {
  accountId: string
  userId: string
  returnTo?: GoogleOAuthReturnTo
}): string {
  const payload: SignedStatePayload = {
    accountId: input.accountId,
    userId: input.userId,
    ...(input.returnTo === 'settings' || input.returnTo === 'bookings'
      ? { returnTo: input.returnTo }
      : {}),
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: Date.now() + STATE_TTL_MS,
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url')
  return `${encoded}.${sig}`
}

/**
 * Verify and decode a signed OAuth state token using timing-safe comparison.
 * Returns null if tampered, malformed, or expired.
 */
export function verifySignedOAuthState(
  state: string,
): { accountId: string; userId: string; returnTo?: GoogleOAuthReturnTo } | null {
  const parts = state.split('.')
  if (parts.length !== 2) return null
  const [encoded, providedSig] = parts
  if (!encoded || !providedSig) return null

  let expectedSig: string
  try {
    expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(encoded)
      .digest('base64url')
  } catch {
    return null
  }

  const providedBuf = Buffer.from(providedSig, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as Partial<SignedStatePayload>
    if (
      typeof parsed.accountId !== 'string' ||
      typeof parsed.userId !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null
    }
    const result: {
      accountId: string
      userId: string
      returnTo?: GoogleOAuthReturnTo
    } = {
      accountId: parsed.accountId,
      userId: parsed.userId,
    }
    if (parsed.returnTo === 'settings' || parsed.returnTo === 'bookings') {
      result.returnTo = parsed.returnTo
    }
    return result
  } catch {
    return null
  }
}

export function buildGoogleAuthUrl(
  state: string,
  credentials: Pick<GoogleOAuthCredentials, 'clientId'>,
  requestOrOrigin?: Request | string,
): string {
  const clientId = credentials.clientId.trim()
  if (!clientId) {
    throw new GoogleOAuthConfigError('Google OAuth Client ID is not configured')
  }
  const redirectUri = resolveRedirectUri(requestOrOrigin)
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_CALENDAR_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

interface GoogleTokenApiBody {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

export async function exchangeCodeForTokens(
  code: string,
  credentials: GoogleOAuthCredentials,
  requestOrOrigin?: Request | string,
): Promise<GoogleTokenExchangeResult> {
  const clientId = credentials.clientId.trim()
  const clientSecret = credentials.clientSecret.trim()
  if (!clientId || !clientSecret) {
    throw new GoogleOAuthConfigError(
      'Google OAuth credentials are not configured',
    )
  }
  const redirectUri = resolveRedirectUri(requestOrOrigin)

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15_000),
  })

  const data = (await res.json().catch(() => null)) as GoogleTokenApiBody | null
  if (!res.ok || !data?.access_token) {
    const detail = data?.error_description ?? data?.error ?? `HTTP ${res.status}`
    throw new Error(`Google token exchange failed: ${detail}`)
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresInSeconds:
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? data.expires_in
        : 3600,
  }
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
  credentials: GoogleOAuthCredentials,
): Promise<GoogleRefreshResult | GoogleRefreshFailure> {
  try {
    const clientId = credentials.clientId.trim()
    const clientSecret = credentials.clientSecret.trim()
    if (!clientId || !clientSecret) {
      return {
        ok: false,
        invalidGrant: false,
        error: 'Google OAuth credentials are not configured',
      }
    }

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15_000),
    })

    const data = (await res.json().catch(() => null)) as GoogleTokenApiBody | null
    if (!res.ok || !data?.access_token) {
      const errCode = data?.error ?? `http_${res.status}`
      return {
        ok: false,
        invalidGrant:
          errCode === 'invalid_grant' ||
          errCode === 'invalid_client' ||
          errCode === 'unauthorized_client',
        error: data?.error_description ?? errCode,
      }
    }

    return {
      ok: true,
      accessToken: data.access_token,
      expiresInSeconds:
        typeof data.expires_in === 'number' && data.expires_in > 0
          ? data.expires_in
          : 3600,
    }
  } catch (err) {
    return {
      ok: false,
      invalidGrant: false,
      error: err instanceof Error ? err.message : 'Token refresh network error',
    }
  }
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  })
  const data = (await res.json().catch(() => null)) as { email?: string } | null
  if (!res.ok || !data?.email) {
    throw new Error(`Failed to fetch Google user email (HTTP ${res.status})`)
  }
  return data.email
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    // Best-effort revocation — local disconnect still proceeds.
    console.warn('[google-calendar] token revoke request failed:', err)
  }
}
