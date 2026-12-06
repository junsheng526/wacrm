import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { getAccountGoogleOAuthCredentials } from '@/lib/google-calendar/config'
import {
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  type GoogleOAuthReturnTo,
  normalizeReturnTo,
  resolveAppUrl,
  verifySignedOAuthState,
} from '@/lib/google-calendar/oauth'

function buildReturnBasePath(returnTo?: GoogleOAuthReturnTo): string {
  return normalizeReturnTo(returnTo) === 'settings'
    ? '/settings?tab=google-calendar'
    : '/bookings?tab=settings'
}

/**
 * GET /api/integrations/google-calendar/callback
 *
 * Validates signed CSRF `state`, confirms the authenticated caller is an
 * admin/owner of that account, exchanges `code` for Google OAuth tokens using
 * the workspace's stored Google Cloud OAuth credentials, encrypts them with
 * AES-256-GCM, and upserts `google_calendar_connections`.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url)
  const appUrl = resolveAppUrl(request)

  const redirectTo = (
    returnTo: GoogleOAuthReturnTo | undefined,
    params: string,
  ): NextResponse =>
    NextResponse.redirect(`${appUrl}${buildReturnBasePath(returnTo)}&${params}`)

  const stateParam = url.searchParams.get('state')?.trim()
  const oauthError = url.searchParams.get('error')
  if (oauthError) {
    const verifiedForError = stateParam
      ? verifySignedOAuthState(stateParam)
      : null
    return redirectTo(
      verifiedForError?.returnTo,
      `error=${encodeURIComponent(oauthError)}`,
    )
  }

  const code = url.searchParams.get('code')?.trim()
  if (!code || !stateParam) {
    return redirectTo(undefined, 'error=missing_code_or_state')
  }

  const verified = verifySignedOAuthState(stateParam)
  if (!verified) {
    return redirectTo(undefined, 'error=invalid_state')
  }

  const returnTo = verified.returnTo

  // Defense in depth: confirm the browser session belongs to the same
  // admin/owner who initiated the OAuth flow.
  let ctx: Awaited<ReturnType<typeof requireRole>>
  try {
    ctx = await requireRole('admin')
  } catch {
    return redirectTo(returnTo, 'error=unauthorized')
  }

  if (ctx.accountId !== verified.accountId || ctx.userId !== verified.userId) {
    return redirectTo(returnTo, 'error=state_mismatch')
  }

  try {
    const creds = await getAccountGoogleOAuthCredentials(ctx.accountId)
    if (creds.status === 'not_configured') {
      return redirectTo(returnTo, 'error=not_configured')
    }
    if (creds.status === 'corrupted') {
      return redirectTo(returnTo, 'error=credentials_corrupted')
    }

    const tokens = await exchangeCodeForTokens(
      code,
      creds.credentials,
      request,
    )
    const googleEmail = await fetchGoogleUserEmail(tokens.accessToken)

    const db = supabaseAdmin()

    // If Google didn't return a new refresh_token (rare when prompt=consent is
    // set, but possible), preserve any previously stored refresh_token.
    let refreshTokenEncrypted: string
    if (tokens.refreshToken) {
      refreshTokenEncrypted = encrypt(tokens.refreshToken)
    } else {
      const { data: existing } = await db
        .from('google_calendar_connections')
        .select('refresh_token_encrypted')
        .eq('account_id', ctx.accountId)
        .maybeSingle()

      if (!existing?.refresh_token_encrypted) {
        return redirectTo(returnTo, 'error=missing_refresh_token')
      }
      refreshTokenEncrypted = existing.refresh_token_encrypted as string
    }

    const tokenExpiresAt = new Date(
      Date.now() + tokens.expiresInSeconds * 1000,
    ).toISOString()

    const { error: upsertErr } = await db
      .from('google_calendar_connections')
      .upsert(
        {
          account_id: ctx.accountId,
          google_email: googleEmail,
          access_token_encrypted: encrypt(tokens.accessToken),
          refresh_token_encrypted: refreshTokenEncrypted,
          token_expires_at: tokenExpiresAt,
          status: 'active',
        },
        { onConflict: 'account_id' },
      )

    if (upsertErr) {
      console.error('[google-calendar] callback upsert failed:', upsertErr)
      return redirectTo(returnTo, 'error=save_failed')
    }

    return redirectTo(returnTo, 'connected=1')
  } catch (err) {
    console.error('[google-calendar] callback error:', err)
    return redirectTo(returnTo, 'error=oauth_exchange_failed')
  }
}
