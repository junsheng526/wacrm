import { supabaseAdmin } from '@/lib/automations/admin-client'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { fetchAllPages } from '@/lib/supabase/paged-query'
import { defaultBookingSettings } from './defaults'
import { formatDateTimeInZone } from './timezone'
import type { Booking } from '@/types'

const MAX_REMINDER_LOOKAHEAD_MINUTES = 7 * 24 * 60 // 7 days
const DEFAULT_REMINDER_MINUTES = 60
const BOOKINGS_PAGE_SIZE = 500

interface ReminderSettingsRow {
  account_id: string
  reminder_enabled: boolean
  reminder_minutes_before: number
}

/**
 * Scan confirmed bookings entering their account's reminder window where
 * `reminder_sent_at IS NULL`, atomically stamp `reminder_sent_at`, and
 * dispatch the `booking.reminder` automation trigger with `meet_link`
 * and `start_time` variables.
 *
 * Preloads `booking_settings` so disabled accounts never starve active
 * accounts and paginates candidate rows so no tenant is skipped.
 */
export async function processBookingReminders(): Promise<number> {
  const admin = supabaseAdmin()
  const now = new Date()
  const nowMs = now.getTime()
  const nowIso = now.toISOString()

  let settingsRows: ReminderSettingsRow[] = []
  try {
    settingsRows = await fetchAllPages<ReminderSettingsRow>((from, to) =>
      admin
        .from('booking_settings')
        .select('account_id, reminder_enabled, reminder_minutes_before')
        .range(from, to),
    )
  } catch (err) {
    console.error('[bookings/reminders] failed to load booking_settings:', err)
    return 0
  }

  const settingsMap = new Map<string, ReminderSettingsRow>()
  let maxWindowMinutes = DEFAULT_REMINDER_MINUTES
  for (const row of settingsRows) {
    settingsMap.set(row.account_id, row)
    if (row.reminder_enabled && row.reminder_minutes_before > maxWindowMinutes) {
      maxWindowMinutes = Math.min(
        row.reminder_minutes_before,
        MAX_REMINDER_LOOKAHEAD_MINUTES,
      )
    }
  }

  const lookaheadIso = new Date(
    nowMs + maxWindowMinutes * 60 * 1000,
  ).toISOString()

  let bookings: Booking[] = []
  try {
    bookings = await fetchAllPages<Booking>(
      (from, to) =>
        admin
          .from('bookings')
          .select('*')
          .eq('status', 'confirmed')
          .is('reminder_sent_at', null)
          .gt('start_time', nowIso)
          .lte('start_time', lookaheadIso)
          .order('start_time', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
      BOOKINGS_PAGE_SIZE,
    )
  } catch (err) {
    console.error('[bookings/reminders] query failed:', err)
    return 0
  }

  if (bookings.length === 0) return 0

  let reminded = 0
  for (const booking of bookings) {
    const cfg = settingsMap.get(booking.account_id)
    const defaults = defaultBookingSettings(booking.account_id)
    const reminderEnabled = cfg ? cfg.reminder_enabled : defaults.reminder_enabled
    const minutesBefore = cfg
      ? cfg.reminder_minutes_before
      : defaults.reminder_minutes_before

    if (!reminderEnabled) continue

    const startMs = new Date(booking.start_time).getTime()
    if (!Number.isFinite(startMs)) continue
    if (startMs - nowMs > minutesBefore * 60 * 1000) continue

    // Atomic claim: only stamp if still confirmed and reminder_sent_at is NULL
    // so overlapping cron runs or concurrent cancellations never double-fire.
    const { data: claimed, error: claimErr } = await admin
      .from('bookings')
      .update({ reminder_sent_at: nowIso })
      .eq('id', booking.id)
      .eq('status', 'confirmed')
      .is('reminder_sent_at', null)
      .select('id')

    if (claimErr || !claimed || claimed.length === 0) continue

    try {
      await runAutomationsForTrigger({
        accountId: booking.account_id,
        triggerType: 'booking.reminder',
        contactId: booking.contact_id,
        context: {
          conversation_id: booking.conversation_id ?? undefined,
          vars: {
            booking_id: booking.id,
            title: booking.title,
            customer_name: booking.customer_name,
            customer_email: booking.customer_email ?? '',
            start_time: booking.start_time,
            end_time: booking.end_time,
            formatted_time: formatDateTimeInZone(
              booking.start_time,
              booking.timezone,
            ),
            timezone: booking.timezone,
            meet_link: booking.meet_link ?? '',
            location_or_link: booking.location_or_link ?? '',
          },
        },
      })
      reminded++
    } catch (err) {
      console.error(
        `[bookings/reminders] dispatch failed for booking ${booking.id}:`,
        err,
      )
    }
  }

  return reminded
}
