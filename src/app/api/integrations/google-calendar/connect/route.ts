import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getAccountGoogleOAuthCredentials } from '@/lib/google-calendar/config'
import {
  buildGoogleAuthUrl,
  createSignedOAuthState,
  GoogleOAuthConfigError,
  normalizeReturnTo,
} from '@/lib/google-calendar/oauth'

/**
 * GET /api/integrations/google-calendar/connect
 *
 * Initiates Google OAuth 2.0 flow for the caller's workspace using the
 * workspace's stored Google Cloud OAuth credentials.
 * Restricted to `owner` and `admin` roles.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')
    const url = new URL(request.url)
    const returnTo = normalizeReturnTo(url.searchParams.get('returnTo'))

    const creds = await getAccountGoogleOAuthCredentials(ctx.accountId)
    if (creds.status === 'not_configured') {
      return NextResponse.json(
        {
          error:
            'Google Calendar OAuth credentials are not configured for this workspace.',
          code: 'not_configured',
        },
        { status: 400 },
      )
    }
    if (creds.status === 'corrupted') {
      return NextResponse.json(
        {
          error:
            'Stored Google Calendar OAuth Client Secret could not be decrypted. Reset and re-save credentials in Settings.',
          code: 'credentials_corrupted',
        },
        { status: 409 },
      )
    }

    const state = createSignedOAuthState({
      accountId: ctx.accountId,
      userId: ctx.userId,
      returnTo,
    })
    const authUrl = buildGoogleAuthUrl(state, creds.credentials, request)
    return NextResponse.redirect(authUrl)
  } catch (err) {
    if (err instanceof GoogleOAuthConfigError) {
      return NextResponse.json({ error: err.message }, { status: 503 })
    }
    return toErrorResponse(err)
  }
}
