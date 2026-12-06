import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadBookingSettings } from '@/lib/bookings/availability'
import { validateBookingSettingsPatch } from '@/lib/bookings/defaults'
import { getGoogleCalendarConnectionSummary } from '@/lib/google-calendar/client'
import { getAccountGoogleOAuthConfigSummary } from '@/lib/google-calendar/config'

/**
 * GET /api/bookings/settings
 *
 * Returns booking settings + non-sensitive Google Calendar connection status.
 */
export async function GET(): Promise<NextResponse> {
  try {
    const ctx = await getCurrentAccount()
    const [settings, configSummary, connection] = await Promise.all([
      loadBookingSettings(ctx.accountId),
      getAccountGoogleOAuthConfigSummary(ctx.accountId),
      getGoogleCalendarConnectionSummary(ctx.accountId),
    ])

    return NextResponse.json({
      settings,
      googleCalendar: {
        configured: configSummary.configured,
        secretCorrupted: configSummary.secret_corrupted,
        connection,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PUT /api/bookings/settings
 *
 * Upserts workspace booking settings. Restricted to owner and admin.
 */
export async function PUT(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const validated = validateBookingSettingsPatch(body)
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 })
    }

    const current = await loadBookingSettings(ctx.accountId)
    const merged = {
      account_id: ctx.accountId,
      enabled: validated.data.enabled ?? current.enabled,
      timezone: validated.data.timezone ?? current.timezone,
      slot_duration_minutes:
        validated.data.slot_duration_minutes ?? current.slot_duration_minutes,
      buffer_minutes: validated.data.buffer_minutes ?? current.buffer_minutes,
      max_bookings_per_slot:
        validated.data.max_bookings_per_slot ?? current.max_bookings_per_slot,
      advance_notice_minutes:
        validated.data.advance_notice_minutes ?? current.advance_notice_minutes,
      max_days_in_advance:
        validated.data.max_days_in_advance ?? current.max_days_in_advance,
      working_hours: validated.data.working_hours ?? current.working_hours,
      default_location_or_link:
        validated.data.default_location_or_link !== undefined
          ? validated.data.default_location_or_link
          : current.default_location_or_link,
      reminder_enabled:
        validated.data.reminder_enabled ?? current.reminder_enabled,
      reminder_minutes_before:
        validated.data.reminder_minutes_before ??
        current.reminder_minutes_before,
    }

    const db = supabaseAdmin()
    const { error } = await db
      .from('booking_settings')
      .upsert(merged, { onConflict: 'account_id' })

    if (error) {
      console.error('[api/bookings/settings] upsert failed:', error)
      return NextResponse.json(
        { error: 'Failed to save booking settings' },
        { status: 500 },
      )
    }

    const settings = await loadBookingSettings(ctx.accountId)
    return NextResponse.json({ settings })
  } catch (err) {
    return toErrorResponse(err)
  }
}
