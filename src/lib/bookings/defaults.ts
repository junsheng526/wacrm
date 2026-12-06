import type {
  BookingSettings,
  DayOfWeekKey,
  WorkingHoursSchedule,
} from '@/types'
import { isValidTimeString, isValidTimezone, parseTimeToMinutes } from './timezone'

export const MAX_BOOKING_TITLE_LENGTH = 200
export const MAX_BOOKING_NAME_LENGTH = 120
export const MAX_BOOKING_PHONE_LENGTH = 40
export const MAX_BOOKING_EMAIL_LENGTH = 254
export const MAX_BOOKING_LOCATION_LENGTH = 500
export const MAX_BOOKING_NOTES_LENGTH = 2000

const BOOKING_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function isValidBookingEmail(email: string): boolean {
  const trimmed = email.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_BOOKING_EMAIL_LENGTH && BOOKING_EMAIL_RE.test(trimmed)
}

export const DAY_OF_WEEK_KEYS: readonly DayOfWeekKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
] as const

export const DEFAULT_WORKING_HOURS: WorkingHoursSchedule = {
  mon: { enabled: true, start: '09:00', end: '17:00' },
  tue: { enabled: true, start: '09:00', end: '17:00' },
  wed: { enabled: true, start: '09:00', end: '17:00' },
  thu: { enabled: true, start: '09:00', end: '17:00' },
  fri: { enabled: true, start: '09:00', end: '17:00' },
  sat: { enabled: false, start: '09:00', end: '13:00' },
  sun: { enabled: false, start: '09:00', end: '13:00' },
}

export function defaultBookingSettings(accountId: string): BookingSettings {
  return {
    account_id: accountId,
    enabled: true,
    timezone: process.env.NEXT_PUBLIC_APP_TIMEZONE || 'Asia/Kuala_Lumpur',
    slot_duration_minutes: 30,
    buffer_minutes: 15,
    max_bookings_per_slot: 1,
    advance_notice_minutes: 60,
    max_days_in_advance: 30,
    working_hours: { ...DEFAULT_WORKING_HOURS },
    default_location_or_link: null,
    reminder_enabled: true,
    reminder_minutes_before: 60,
  }
}

export function normalizeWorkingHours(input: unknown): WorkingHoursSchedule {
  const result: WorkingHoursSchedule = {
    mon: { ...DEFAULT_WORKING_HOURS.mon },
    tue: { ...DEFAULT_WORKING_HOURS.tue },
    wed: { ...DEFAULT_WORKING_HOURS.wed },
    thu: { ...DEFAULT_WORKING_HOURS.thu },
    fri: { ...DEFAULT_WORKING_HOURS.fri },
    sat: { ...DEFAULT_WORKING_HOURS.sat },
    sun: { ...DEFAULT_WORKING_HOURS.sun },
  }

  if (!input || typeof input !== 'object') return result
  const record = input as Record<string, unknown>

  for (const key of DAY_OF_WEEK_KEYS) {
    const raw = record[key]
    if (!raw || typeof raw !== 'object') continue
    const day = raw as Record<string, unknown>
    const enabled =
      typeof day.enabled === 'boolean' ? day.enabled : result[key].enabled
    const start =
      typeof day.start === 'string' && isValidTimeString(day.start)
        ? day.start
        : result[key].start
    const end =
      typeof day.end === 'string' && isValidTimeString(day.end)
        ? day.end
        : result[key].end
    result[key] = { enabled, start, end }
  }

  return result
}

export type BookingSettingsPatch = Partial<
  Omit<BookingSettings, 'account_id' | 'created_at' | 'updated_at'>
>

export function validateBookingSettingsPatch(
  body: unknown,
): { ok: true; data: BookingSettingsPatch } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON payload' }
  }
  const input = body as Record<string, unknown>
  const data: BookingSettingsPatch = {}

  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') {
      return { ok: false, error: 'enabled must be a boolean' }
    }
    data.enabled = input.enabled
  }

  if (input.timezone !== undefined) {
    if (
      typeof input.timezone !== 'string' ||
      input.timezone.trim().length === 0 ||
      !isValidTimezone(input.timezone.trim())
    ) {
      return { ok: false, error: 'Invalid IANA timezone' }
    }
    data.timezone = input.timezone.trim()
  }

  if (input.slot_duration_minutes !== undefined) {
    const v = input.slot_duration_minutes
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 5 || v > 480) {
      return {
        ok: false,
        error: 'slot_duration_minutes must be an integer between 5 and 480',
      }
    }
    data.slot_duration_minutes = v
  }

  if (input.buffer_minutes !== undefined) {
    const v = input.buffer_minutes
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 240) {
      return {
        ok: false,
        error: 'buffer_minutes must be an integer between 0 and 240',
      }
    }
    data.buffer_minutes = v
  }

  if (input.max_bookings_per_slot !== undefined) {
    const v = input.max_bookings_per_slot
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 100) {
      return {
        ok: false,
        error: 'max_bookings_per_slot must be an integer between 1 and 100',
      }
    }
    data.max_bookings_per_slot = v
  }

  if (input.advance_notice_minutes !== undefined) {
    const v = input.advance_notice_minutes
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 43200) {
      return {
        ok: false,
        error: 'advance_notice_minutes must be a non-negative integer',
      }
    }
    data.advance_notice_minutes = v
  }

  if (input.max_days_in_advance !== undefined) {
    const v = input.max_days_in_advance
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 365) {
      return {
        ok: false,
        error: 'max_days_in_advance must be an integer between 1 and 365',
      }
    }
    data.max_days_in_advance = v
  }

  if (input.working_hours !== undefined) {
    if (
      !input.working_hours ||
      typeof input.working_hours !== 'object' ||
      Array.isArray(input.working_hours)
    ) {
      return { ok: false, error: 'working_hours must be an object' }
    }
    const rawSchedule = input.working_hours as Record<string, unknown>
    for (const [key, dayVal] of Object.entries(rawSchedule)) {
      if (!(DAY_OF_WEEK_KEYS as readonly string[]).includes(key)) {
        return { ok: false, error: `Invalid weekday key: ${key}` }
      }
      if (!dayVal || typeof dayVal !== 'object' || Array.isArray(dayVal)) {
        return { ok: false, error: `Working hours entry for ${key} must be an object` }
      }
      const dayObj = dayVal as Record<string, unknown>
      if (dayObj.enabled !== undefined && typeof dayObj.enabled !== 'boolean') {
        return { ok: false, error: `Working hours enabled must be a boolean for ${key}` }
      }
      if (
        dayObj.start !== undefined &&
        (typeof dayObj.start !== 'string' || !isValidTimeString(dayObj.start))
      ) {
        return {
          ok: false,
          error: `Working hours start time must be HH:mm for ${key}`,
        }
      }
      if (
        dayObj.end !== undefined &&
        (typeof dayObj.end !== 'string' || !isValidTimeString(dayObj.end))
      ) {
        return {
          ok: false,
          error: `Working hours end time must be HH:mm for ${key}`,
        }
      }
    }

    const normalized = normalizeWorkingHours(input.working_hours)
    for (const key of DAY_OF_WEEK_KEYS) {
      const day = normalized[key]
      if (
        day.enabled &&
        parseTimeToMinutes(day.end) <= parseTimeToMinutes(day.start)
      ) {
        return {
          ok: false,
          error: `Working hours end time must be after start time for ${key}`,
        }
      }
    }
    data.working_hours = normalized
  }

  if (input.default_location_or_link !== undefined) {
    if (
      input.default_location_or_link !== null &&
      typeof input.default_location_or_link !== 'string'
    ) {
      return {
        ok: false,
        error: 'default_location_or_link must be a string or null',
      }
    }
    const trimmed =
      typeof input.default_location_or_link === 'string'
        ? input.default_location_or_link.trim()
        : ''
    if (trimmed.length > MAX_BOOKING_LOCATION_LENGTH) {
      return {
        ok: false,
        error: `default_location_or_link must be ${MAX_BOOKING_LOCATION_LENGTH} characters or fewer`,
      }
    }
    data.default_location_or_link = trimmed || null
  }

  if (input.reminder_enabled !== undefined) {
    if (typeof input.reminder_enabled !== 'boolean') {
      return { ok: false, error: 'reminder_enabled must be a boolean' }
    }
    data.reminder_enabled = input.reminder_enabled
  }

  if (input.reminder_minutes_before !== undefined) {
    const v = input.reminder_minutes_before
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 5 || v > 10080) {
      return {
        ok: false,
        error: 'reminder_minutes_before must be an integer between 5 and 10080',
      }
    }
    data.reminder_minutes_before = v
  }

  return { ok: true, data }
}
