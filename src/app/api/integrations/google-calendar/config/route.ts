import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { canEditSettings } from '@/lib/auth/roles'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { getGoogleCalendarConnectionSummary } from '@/lib/google-calendar/client'
import {
  getAccountGoogleOAuthConfigSummary,
  isValidGoogleClientId,
  isValidGoogleClientSecret,
} from '@/lib/google-calendar/config'
import {
  resolveRedirectUri,
  revokeGoogleToken,
} from '@/lib/google-calendar/oauth'

interface SaveGoogleCalendarConfigBody {
  client_id?: unknown
  client_secret?: unknown
}

/**
 * GET /api/integrations/google-calendar/config
 *
 * Workspace members can read non-sensitive configuration status, redirect URI,
 * connection summary, and whether they can edit settings. `client_id` is
 * returned only to `admin+`. `client_secret` and `client_secret_encrypted`
 * are NEVER returned.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await getCurrentAccount()
    const canEdit = canEditSettings(ctx.role)

    const [summary, connection] = await Promise.all([
      getAccountGoogleOAuthConfigSummary(ctx.accountId, {
        includeClientId: canEdit,
      }),
      getGoogleCalendarConnectionSummary(ctx.accountId),
    ])

    return NextResponse.json({
      configured: summary.configured,
      secret_corrupted: summary.secret_corrupted,
      has_client_secret: summary.has_client_secret,
      ...(canEdit ? { client_id: summary.client_id ?? null } : {}),
      redirect_uri: resolveRedirectUri(request),
      connection,
      can_edit: canEdit,
      updated_at: summary.updated_at,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/integrations/google-calendar/config
 *
 * Saves or updates the workspace's Google Cloud OAuth 2.0 Client ID and
 * AES-256-GCM encrypted Client Secret. Restricted to `owner` and `admin`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')

    const limit = checkRateLimit(
      `google-calendar-config:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as SaveGoogleCalendarConfigBody | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    if (typeof body.client_id !== 'string' || !body.client_id.trim()) {
      return NextResponse.json(
        { error: 'Google OAuth Client ID is required', field: 'client_id' },
        { status: 400 },
      )
    }

    const clientId = body.client_id.trim()
    if (!isValidGoogleClientId(clientId)) {
      return NextResponse.json(
        {
          error:
            'Client ID must be a valid Google OAuth Web Client ID ending in .apps.googleusercontent.com',
          field: 'client_id',
        },
        { status: 400 },
      )
    }

    if (
      body.client_secret !== undefined &&
      body.client_secret !== null &&
      typeof body.client_secret !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Client Secret must be a string', field: 'client_secret' },
        { status: 400 },
      )
    }

    const rawClientSecret =
      typeof body.client_secret === 'string' ? body.client_secret.trim() : ''

    const { data: existing, error: existingErr } = await ctx.supabase
      .from('google_calendar_config')
      .select('client_id, client_secret_encrypted')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (existingErr) {
      console.error(
        '[google-calendar/config POST] failed to inspect existing config:',
        existingErr,
      )
      return NextResponse.json(
        { error: 'Failed to load existing Google Calendar configuration' },
        { status: 500 },
      )
    }

    const clientIdChanged = Boolean(existing && existing.client_id !== clientId)

    let clientSecretEncrypted: string
    if (rawClientSecret.length > 0) {
      if (!isValidGoogleClientSecret(rawClientSecret)) {
        return NextResponse.json(
          {
            error:
              'Please enter a valid Google OAuth Client Secret (at least 12 characters, no spaces)',
            field: 'client_secret',
          },
          { status: 400 },
        )
      }
      try {
        clientSecretEncrypted = encrypt(rawClientSecret)
      } catch (err) {
        console.error(
          '[google-calendar/config POST] encryption failed:',
          err instanceof Error ? err.message : 'encrypt error',
        )
        return NextResponse.json(
          { error: 'Server encryption key is not configured' },
          { status: 500 },
        )
      }
    } else {
      if (!existing) {
        return NextResponse.json(
          {
            error: 'Google OAuth Client Secret is required',
            field: 'client_secret',
          },
          { status: 400 },
        )
      }
      if (existing.client_id !== clientId) {
        return NextResponse.json(
          {
            error:
              'Please provide the Client Secret when changing the Client ID',
            field: 'client_secret',
          },
          { status: 400 },
        )
      }

      let existingSecretValid = false
      if (
        typeof existing.client_secret_encrypted === 'string' &&
        existing.client_secret_encrypted
      ) {
        try {
          existingSecretValid =
            decrypt(existing.client_secret_encrypted).trim().length > 0
        } catch {
          existingSecretValid = false
        }
      }

      if (!existingSecretValid) {
        return NextResponse.json(
          {
            error:
              'Stored Client Secret could not be decrypted. Please re-enter your Client Secret.',
            field: 'client_secret',
          },
          { status: 400 },
        )
      }

      clientSecretEncrypted = existing.client_secret_encrypted as string
    }

    const { error: upsertErr } = await ctx.supabase
      .from('google_calendar_config')
      .upsert(
        {
          account_id: ctx.accountId,
          user_id: ctx.userId,
          client_id: clientId,
          client_secret_encrypted: clientSecretEncrypted,
        },
        { onConflict: 'account_id' },
      )

    if (upsertErr) {
      console.error('[google-calendar/config POST] upsert failed:', upsertErr)
      return NextResponse.json(
        { error: 'Failed to save Google Calendar configuration' },
        { status: 500 },
      )
    }

    if (clientIdChanged) {
      const { error: connErr } = await ctx.supabase
        .from('google_calendar_connections')
        .update({ status: 'error' })
        .eq('account_id', ctx.accountId)

      if (connErr) {
        console.error(
          '[google-calendar/config POST] failed to mark stale connection as error:',
          connErr,
        )
      }
    }

    const [summary, connection] = await Promise.all([
      getAccountGoogleOAuthConfigSummary(ctx.accountId, {
        includeClientId: true,
      }),
      getGoogleCalendarConnectionSummary(ctx.accountId),
    ])

    return NextResponse.json({
      success: true,
      configured: summary.configured,
      secret_corrupted: summary.secret_corrupted,
      has_client_secret: summary.has_client_secret,
      client_id: summary.client_id ?? null,
      redirect_uri: resolveRedirectUri(request),
      connection,
      can_edit: true,
      updated_at: summary.updated_at,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/integrations/google-calendar/config
 *
 * Best-effort revokes/deletes the active Google account connection and removes
 * the workspace's stored Google OAuth app credentials. Restricted to `admin+`.
 */
export async function DELETE(): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')

    const limit = checkRateLimit(
      `google-calendar-config:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const { data: existingConn } = await ctx.supabase
      .from('google_calendar_connections')
      .select('refresh_token_encrypted, access_token_encrypted')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (existingConn) {
      try {
        const encryptedToken =
          existingConn.refresh_token_encrypted ||
          existingConn.access_token_encrypted
        if (typeof encryptedToken === 'string' && encryptedToken) {
          await revokeGoogleToken(decrypt(encryptedToken))
        }
      } catch {
        // Best-effort revocation — proceed with cleanup even on decrypt/network failure.
      }

      const { error: connDelErr } = await ctx.supabase
        .from('google_calendar_connections')
        .delete()
        .eq('account_id', ctx.accountId)

      if (connDelErr) {
        console.error(
          '[google-calendar/config DELETE] failed to delete connection:',
          connDelErr,
        )
      }
    }

    const { error: configDelErr } = await ctx.supabase
      .from('google_calendar_config')
      .delete()
      .eq('account_id', ctx.accountId)

    if (configDelErr) {
      console.error(
        '[google-calendar/config DELETE] failed to delete config:',
        configDelErr,
      )
      return NextResponse.json(
        { error: 'Failed to delete Google Calendar configuration' },
        { status: 500 },
      )
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
