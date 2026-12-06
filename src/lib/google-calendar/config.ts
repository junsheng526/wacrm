import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import type { GoogleOAuthCredentials } from './oauth'
import type { GoogleCalendarConfigSummary } from '@/types'

// ============================================================
// Per-tenant Google Calendar OAuth app credential loader.
// Strictly tenant-isolated — NEVER falls back to global env vars.
// ============================================================

export const GOOGLE_CLIENT_ID_RE =
  /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,}\.apps\.googleusercontent\.com$/

/** Validate a Google Cloud OAuth 2.0 Web Client ID string. */
export function isValidGoogleClientId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return (
    trimmed.length > 0 &&
    trimmed.length <= 256 &&
    GOOGLE_CLIENT_ID_RE.test(trimmed)
  )
}

/** Validate a Google Cloud OAuth 2.0 Client Secret string. */
export function isValidGoogleClientSecret(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return (
    trimmed.length >= 12 &&
    trimmed.length <= 512 &&
    /^[\x21-\x7E]+$/.test(trimmed) &&
    !GOOGLE_CLIENT_ID_RE.test(trimmed)
  )
}

interface GoogleCalendarConfigRow {
  account_id: string
  user_id: string | null
  client_id: string
  client_secret_encrypted: string
  created_at: string
  updated_at: string
}

export type AccountGoogleOAuthCredentialsResult =
  | {
      status: 'ok'
      credentials: GoogleOAuthCredentials
      userId: string | null
    }
  | {
      status: 'not_configured'
    }
  | {
      status: 'corrupted'
      clientId: string
    }

/**
 * Load and decrypt the workspace's own Google OAuth client credentials.
 * Never falls back to `process.env.GOOGLE_CLIENT_ID` or
 * `process.env.GOOGLE_CLIENT_SECRET`.
 */
export async function getAccountGoogleOAuthCredentials(
  accountId: string,
): Promise<AccountGoogleOAuthCredentialsResult> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('google_calendar_config')
    .select('client_id, client_secret_encrypted, user_id')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) {
    console.error(
      `[google-calendar] failed to load OAuth config for account ${accountId}:`,
      error.message,
    )
    throw new Error('Failed to load Google Calendar OAuth configuration')
  }

  if (!data) {
    return { status: 'not_configured' }
  }

  const row = data as Pick<
    GoogleCalendarConfigRow,
    'client_id' | 'client_secret_encrypted' | 'user_id'
  >
  const clientId = typeof row.client_id === 'string' ? row.client_id.trim() : ''
  if (!clientId || typeof row.client_secret_encrypted !== 'string' || !row.client_secret_encrypted) {
    return { status: 'corrupted', clientId }
  }

  try {
    const clientSecret = decrypt(row.client_secret_encrypted).trim()
    if (!clientSecret) {
      return { status: 'corrupted', clientId }
    }
    return {
      status: 'ok',
      credentials: { clientId, clientSecret },
      userId: row.user_id ?? null,
    }
  } catch (err) {
    console.error(
      `[google-calendar] failed to decrypt OAuth client secret for account ${accountId}:`,
      err instanceof Error ? err.message : 'decrypt error',
    )
    return { status: 'corrupted', clientId }
  }
}

/**
 * Return non-secret OAuth config summary for UI & settings endpoints.
 * NEVER returns `client_secret` or `client_secret_encrypted`.
 * Only includes `client_id` when `options.includeClientId` is true (admin+).
 */
export async function getAccountGoogleOAuthConfigSummary(
  accountId: string,
  options?: { includeClientId?: boolean },
): Promise<GoogleCalendarConfigSummary> {
  const includeClientId = Boolean(options?.includeClientId)
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('google_calendar_config')
    .select('client_id, client_secret_encrypted, created_at, updated_at')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) {
    console.error(
      `[google-calendar] failed to load OAuth config summary for account ${accountId}:`,
      error.message,
    )
    throw new Error('Failed to load Google Calendar OAuth configuration')
  }

  if (!data) {
    return {
      configured: false,
      secret_corrupted: false,
      has_client_secret: false,
      ...(includeClientId ? { client_id: null } : {}),
      created_at: null,
      updated_at: null,
    }
  }

  const row = data as Pick<
    GoogleCalendarConfigRow,
    'client_id' | 'client_secret_encrypted' | 'created_at' | 'updated_at'
  >

  let secretValid = false
  if (typeof row.client_secret_encrypted === 'string' && row.client_secret_encrypted) {
    try {
      secretValid = decrypt(row.client_secret_encrypted).trim().length > 0
    } catch {
      secretValid = false
    }
  }

  return {
    configured: secretValid,
    secret_corrupted: !secretValid,
    has_client_secret: secretValid,
    ...(includeClientId ? { client_id: row.client_id } : {}),
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  }
}
