import { supabaseAdmin } from '@/lib/ai/admin-client'
import {
  getGoogleBusyIntervals,
  type BusyInterval,
} from '@/lib/google-calendar/client'
import type { AvailableSlot, BookingSettings } from '@/types'
import { defaultBookingSettings, normalizeWorkingHours } from './defaults'
import {
  addDaysToDateString,
  diffDaysBetweenDateStrings,
  getZonedDateString,
  getZonedTimeString,
  getZonedWeekdayKey,
  isValidDateString,
  isValidTimezone,
  zonedDateTimeToUtc,
} from './timezone'

// ============================================================
// Unified Availability Engine
//
// Merges working hours, buffer/notice rules, local Postgres
// bookings, and live Google Calendar FreeBusy intervals.
// ============================================================

export interface LocalBookingInterval {
  id: string
  start_time: string
  end_time: string
}

export interface ComputeSlotsInput {
  /** Target date in `YYYY-MM-DD` (workspace timezone). */
  date: string
  settings: BookingSettings
  now: Date
  localBookings: LocalBookingInterval[]
  googleBusyIntervals: BusyInterval[]
}

function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd
}

/**
 * Pure slot generator — deterministic and unit-testable with zero I/O.
 */
export function computeAvailableSlots(
  input: ComputeSlotsInput,
): AvailableSlot[] {
  const { date, settings, now, localBookings, googleBusyIntervals } = input
  if (!settings.enabled || !isValidDateString(date)) return []

  const tz = settings.timezone
  const todayStr = getZonedDateString(now, tz)
  const daysAhead = diffDaysBetweenDateStrings(todayStr, date)
  if (daysAhead < 0 || daysAhead > settings.max_days_in_advance) {
    return []
  }

  const weekday = getZonedWeekdayKey(date, tz)
  const dayHours = settings.working_hours[weekday]
  if (!dayHours || !dayHours.enabled) return []

  const workStartUtc = zonedDateTimeToUtc(date, dayHours.start, tz)
  const workEndUtc = zonedDateTimeToUtc(date, dayHours.end, tz)
  if (workEndUtc.getTime() <= workStartUtc.getTime()) return []

  const durationMs = settings.slot_duration_minutes * 60 * 1000
  const bufferMs = settings.buffer_minutes * 60 * 1000
  const earliestAllowedMs =
    now.getTime() + settings.advance_notice_minutes * 60 * 1000

  const parsedLocal = localBookings
    .map((b) => ({
      startMs: new Date(b.start_time).getTime() - bufferMs,
      endMs: new Date(b.end_time).getTime() + bufferMs,
    }))
    .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs))

  const parsedGoogle = googleBusyIntervals
    .map((g) => ({
      startMs: new Date(g.start).getTime(),
      endMs: new Date(g.end).getTime(),
    }))
    .filter((g) => Number.isFinite(g.startMs) && Number.isFinite(g.endMs))

  const slots: AvailableSlot[] = []
  let cursorMs = workStartUtc.getTime()
  const workEndMs = workEndUtc.getTime()

  while (cursorMs + durationMs <= workEndMs) {
    const slotStartMs = cursorMs
    const slotEndMs = cursorMs + durationMs

    if (slotStartMs >= earliestAllowedMs) {
      const blockedByGoogle = parsedGoogle.some((g) =>
        intervalsOverlap(slotStartMs, slotEndMs, g.startMs, g.endMs),
      )

      if (!blockedByGoogle) {
        const overlappingLocalCount = parsedLocal.reduce(
          (count, b) =>
            intervalsOverlap(slotStartMs, slotEndMs, b.startMs, b.endMs)
              ? count + 1
              : count,
          0,
        )

        if (overlappingLocalCount < settings.max_bookings_per_slot) {
          const startDate = new Date(slotStartMs)
          const endDate = new Date(slotEndMs)
          slots.push({
            start: startDate.toISOString(),
            end: endDate.toISOString(),
            label: getZonedTimeString(startDate, tz),
          })
        }
      }
    }

    cursorMs += durationMs
  }

  return slots
}

/**
 * Load booking settings for an account, falling back to defaults if the
 * workspace has not customized them yet.
 */
export async function loadBookingSettings(
  accountId: string,
): Promise<BookingSettings> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('booking_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error || !data) {
    return defaultBookingSettings(accountId)
  }

  const tz =
    typeof data.timezone === 'string' && isValidTimezone(data.timezone)
      ? data.timezone
      : 'Asia/Kuala_Lumpur'

  return {
    account_id: data.account_id as string,
    enabled: Boolean(data.enabled),
    timezone: tz,
    slot_duration_minutes: Number(data.slot_duration_minutes) || 30,
    buffer_minutes: Number(data.buffer_minutes) || 0,
    max_bookings_per_slot: Number(data.max_bookings_per_slot) || 1,
    advance_notice_minutes: Number(data.advance_notice_minutes) || 0,
    max_days_in_advance: Number(data.max_days_in_advance) || 30,
    working_hours: normalizeWorkingHours(data.working_hours),
    default_location_or_link:
      (data.default_location_or_link as string | null) ?? null,
    reminder_enabled: Boolean(data.reminder_enabled),
    reminder_minutes_before: Number(data.reminder_minutes_before) || 60,
    created_at: data.created_at as string | undefined,
    updated_at: data.updated_at as string | undefined,
  }
}

export interface AvailableSlotsResult {
  date: string
  timezone: string
  enabled: boolean
  slotDurationMinutes: number
  slots: AvailableSlot[]
}

/**
 * Compute real-time available booking slots for an account on a given
 * `YYYY-MM-DD` date in the workspace's timezone, merging local Postgres
 * bookings and live Google Calendar FreeBusy blocks.
 */
export async function getAvailableSlots(args: {
  accountId: string
  date: string
  excludeBookingId?: string
}): Promise<AvailableSlotsResult> {
  const { accountId, date, excludeBookingId } = args
  const settings = await loadBookingSettings(accountId)

  if (!settings.enabled || !isValidDateString(date)) {
    return {
      date,
      timezone: settings.timezone,
      enabled: settings.enabled,
      slotDurationMinutes: settings.slot_duration_minutes,
      slots: [],
    }
  }

  const dayStartUtc = zonedDateTimeToUtc(date, '00:00', settings.timezone)
  const dayEndUtc = zonedDateTimeToUtc(
    addDaysToDateString(date, 1),
    '00:00',
    settings.timezone,
  )
  // Pad query window by buffer so bookings near midnight boundaries are included.
  const bufferPadMs = settings.buffer_minutes * 60 * 1000
  const queryStartIso = new Date(
    dayStartUtc.getTime() - bufferPadMs,
  ).toISOString()
  const queryEndIso = new Date(dayEndUtc.getTime() + bufferPadMs).toISOString()

  const db = supabaseAdmin()
  let bookingsQuery = db
    .from('bookings')
    .select('id, start_time, end_time')
    .eq('account_id', accountId)
    .in('status', ['pending', 'confirmed'])
    .lt('start_time', queryEndIso)
    .gt('end_time', queryStartIso)

  if (excludeBookingId) {
    bookingsQuery = bookingsQuery.neq('id', excludeBookingId)
  }

  const [localRes, googleBusy] = await Promise.all([
    bookingsQuery,
    getGoogleBusyIntervals(
      accountId,
      dayStartUtc.toISOString(),
      dayEndUtc.toISOString(),
    ),
  ])

  const localBookings = ((localRes.data ?? []) as LocalBookingInterval[]).filter(
    (b) => b.id !== excludeBookingId,
  )

  const slots = computeAvailableSlots({
    date,
    settings,
    now: new Date(),
    localBookings,
    googleBusyIntervals: googleBusy,
  })

  return {
    date,
    timezone: settings.timezone,
    enabled: settings.enabled,
    slotDurationMinutes: settings.slot_duration_minutes,
    slots,
  }
}

/**
 * Check only Google Calendar FreeBusy availability for an interval (so
 * callers can check external HTTP busy blocks before opening an atomic
 * Postgres transaction lock).
 */
export async function isGoogleIntervalAvailable(args: {
  accountId: string
  startTimeIso: string
  endTimeIso: string
}): Promise<boolean> {
  const startMs = new Date(args.startTimeIso).getTime()
  const endMs = new Date(args.endTimeIso).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false
  }
  const googleBusy = await getGoogleBusyIntervals(
    args.accountId,
    args.startTimeIso,
    args.endTimeIso,
  )
  return !googleBusy.some((g) => {
    const gStart = new Date(g.start).getTime()
    const gEnd = new Date(g.end).getTime()
    return Number.isFinite(gStart) && Number.isFinite(gEnd) && intervalsOverlap(startMs, endMs, gStart, gEnd)
  })
}

/**
 * Re-verify whether a specific `[startTimeIso, endTimeIso]` interval is
 * still available (against both local bookings and Google Calendar).
 */
export async function isIntervalAvailable(args: {
  accountId: string
  startTimeIso: string
  endTimeIso: string
  excludeBookingId?: string
}): Promise<boolean> {
  const { accountId, startTimeIso, endTimeIso, excludeBookingId } = args
  const settings = await loadBookingSettings(accountId)
  const startMs = new Date(startTimeIso).getTime()
  const endMs = new Date(endTimeIso).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false
  }

  const bufferMs = settings.buffer_minutes * 60 * 1000
  const queryStartIso = new Date(startMs - bufferMs).toISOString()
  const queryEndIso = new Date(endMs + bufferMs).toISOString()

  const db = supabaseAdmin()
  let localQuery = db
    .from('bookings')
    .select('id, start_time, end_time')
    .eq('account_id', accountId)
    .in('status', ['pending', 'confirmed'])
    .lt('start_time', queryEndIso)
    .gt('end_time', queryStartIso)

  if (excludeBookingId) {
    localQuery = localQuery.neq('id', excludeBookingId)
  }

  const [localRes, googleBusy] = await Promise.all([
    localQuery,
    getGoogleBusyIntervals(accountId, startTimeIso, endTimeIso),
  ])

  const blockedByGoogle = googleBusy.some((g) => {
    const gStart = new Date(g.start).getTime()
    const gEnd = new Date(g.end).getTime()
    return intervalsOverlap(startMs, endMs, gStart, gEnd)
  })
  if (blockedByGoogle) return false

  const overlappingLocal = ((localRes.data ?? []) as LocalBookingInterval[]).filter(
    (b) => {
      if (b.id === excludeBookingId) return false
      const bStart = new Date(b.start_time).getTime() - bufferMs
      const bEnd = new Date(b.end_time).getTime() + bufferMs
      return intervalsOverlap(startMs, endMs, bStart, bEnd)
    },
  )

  return overlappingLocal.length < settings.max_bookings_per_slot
}
