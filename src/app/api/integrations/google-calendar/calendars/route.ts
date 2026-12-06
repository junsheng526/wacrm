import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { listGoogleCalendars } from '@/lib/google-calendar/client'

/**
 * GET /api/integrations/google-calendar/calendars
 *
 * Lists writable calendars on the connected Google account for the
 * Settings calendar selector dropdown.
 */
export async function GET(): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')
    const calendars = await listGoogleCalendars(ctx.accountId)
    return NextResponse.json({ calendars })
  } catch (err) {
    return toErrorResponse(err)
  }
}

interface PatchConnectionBody {
  calendar_id?: unknown
  auto_create_meet?: unknown
  send_guest_invites?: unknown
}

/**
 * PATCH /api/integrations/google-calendar/calendars
 *
 * Updates Google Calendar sync preferences (`calendar_id`,
 * `auto_create_meet`, `send_guest_invites`) for the workspace.
 */
export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as PatchConnectionBody | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const patch: Record<string, unknown> = {}
    if (body.calendar_id !== undefined) {
      if (
        typeof body.calendar_id !== 'string' ||
        body.calendar_id.trim().length === 0 ||
        body.calendar_id.length > 256
      ) {
        return NextResponse.json(
          { error: 'calendar_id must be a non-empty string' },
          { status: 400 },
        )
      }
      patch.calendar_id = body.calendar_id.trim()
    }
    if (body.auto_create_meet !== undefined) {
      if (typeof body.auto_create_meet !== 'boolean') {
        return NextResponse.json(
          { error: 'auto_create_meet must be a boolean' },
          { status: 400 },
        )
      }
      patch.auto_create_meet = body.auto_create_meet
    }
    if (body.send_guest_invites !== undefined) {
      if (typeof body.send_guest_invites !== 'boolean') {
        return NextResponse.json(
          { error: 'send_guest_invites must be a boolean' },
          { status: 400 },
        )
      }
      patch.send_guest_invites = body.send_guest_invites
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json(
        { error: 'No valid fields provided to update' },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()
    const { data: connection, error } = await db
      .from('google_calendar_connections')
      .update(patch)
      .eq('account_id', ctx.accountId)
      .select(
        'account_id, google_email, calendar_id, auto_create_meet, send_guest_invites, status, created_at, updated_at',
      )
      .maybeSingle()

    if (error) {
      console.error('[google-calendar] patch preferences failed:', error)
      return NextResponse.json(
        { error: 'Failed to update Google Calendar preferences' },
        { status: 500 },
      )
    }

    if (!connection) {
      return NextResponse.json(
        { error: 'Google Calendar is not connected for this workspace' },
        { status: 404 },
      )
    }

    return NextResponse.json({ connection })
  } catch (err) {
    return toErrorResponse(err)
  }
}
