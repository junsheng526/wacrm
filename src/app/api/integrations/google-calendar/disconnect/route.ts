import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { revokeGoogleToken } from '@/lib/google-calendar/oauth'

/**
 * POST /api/integrations/google-calendar/disconnect
 *
 * Revokes the stored Google OAuth token (best-effort) and deletes the
 * connection row for the caller's workspace. Restricted to owner/admin.
 */
export async function POST(): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')
    const db = supabaseAdmin()

    const { data: existing } = await db
      .from('google_calendar_connections')
      .select('refresh_token_encrypted, access_token_encrypted')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (existing) {
      try {
        const tokenToRevoke = decrypt(
          (existing.refresh_token_encrypted ||
            existing.access_token_encrypted) as string,
        )
        await revokeGoogleToken(tokenToRevoke)
      } catch {
        // Ignore decryption failure during disconnect — still delete the row.
      }

      const { error: delErr } = await db
        .from('google_calendar_connections')
        .delete()
        .eq('account_id', ctx.accountId)

      if (delErr) {
        console.error('[google-calendar] disconnect delete failed:', delErr)
        return NextResponse.json(
          { error: 'Failed to disconnect Google Calendar' },
          { status: 500 },
        )
      }
    }

    return NextResponse.json({ disconnected: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
