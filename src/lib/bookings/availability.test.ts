import { describe, it, expect } from 'vitest'
import { computeAvailableSlots } from './availability'
import { defaultBookingSettings } from './defaults'
import { zonedDateTimeToUtc } from './timezone'

describe('computeAvailableSlots', () => {
  const baseSettings = () => {
    const s = defaultBookingSettings('acct-1')
    s.timezone = 'Asia/Kuala_Lumpur'
    s.slot_duration_minutes = 30
    s.buffer_minutes = 15
    s.advance_notice_minutes = 60
    s.max_days_in_advance = 30
    s.max_bookings_per_slot = 1
    s.working_hours = {
      ...s.working_hours,
      mon: { enabled: true, start: '09:00', end: '12:00' },
      sun: { enabled: false, start: '09:00', end: '12:00' },
    }
    return s
  }

  // 2026-12-07 is a Monday.
  const targetDate = '2026-12-07'
  const now = new Date('2026-12-06T00:00:00.000Z')

  it('generates working-hour slots in workspace timezone when nothing is booked', () => {
    const slots = computeAvailableSlots({
      date: targetDate,
      settings: baseSettings(),
      now,
      localBookings: [],
      googleBusyIntervals: [],
    })

    expect(slots.map((s) => s.label)).toEqual([
      '09:00',
      '09:30',
      '10:00',
      '10:30',
      '11:00',
      '11:30',
    ])
  })

  it('immediately removes slots overlapping a manual Google Calendar busy block', () => {
    // Personal dentist appointment 10:00–11:00 MYT on Google Calendar
    const busyStart = zonedDateTimeToUtc(
      targetDate,
      '10:00',
      'Asia/Kuala_Lumpur',
    ).toISOString()
    const busyEnd = zonedDateTimeToUtc(
      targetDate,
      '11:00',
      'Asia/Kuala_Lumpur',
    ).toISOString()

    const slots = computeAvailableSlots({
      date: targetDate,
      settings: baseSettings(),
      now,
      localBookings: [],
      googleBusyIntervals: [{ start: busyStart, end: busyEnd }],
    })

    expect(slots.map((s) => s.label)).toEqual([
      '09:00',
      '09:30',
      '11:00',
      '11:30',
    ])
  })

  it('enforces buffer_minutes around local Postgres bookings', () => {
    // 09:30–10:00 MYT booked with 15 min buffer → blocks 09:15–10:15 (so 09:00, 09:30, 10:00 are blocked)
    const start = zonedDateTimeToUtc(
      targetDate,
      '09:30',
      'Asia/Kuala_Lumpur',
    ).toISOString()
    const end = zonedDateTimeToUtc(
      targetDate,
      '10:00',
      'Asia/Kuala_Lumpur',
    ).toISOString()

    const slots = computeAvailableSlots({
      date: targetDate,
      settings: baseSettings(),
      now,
      localBookings: [{ id: 'b1', start_time: start, end_time: end }],
      googleBusyIntervals: [],
    })

    expect(slots.map((s) => s.label)).toEqual(['10:30', '11:00', '11:30'])
  })

  it('returns empty array on disabled weekdays or beyond max_days_in_advance', () => {
    // 2026-12-06 is Sunday (disabled)
    expect(
      computeAvailableSlots({
        date: '2026-12-06',
        settings: baseSettings(),
        now,
        localBookings: [],
        googleBusyIntervals: [],
      }),
    ).toEqual([])

    // Far future beyond 30 days
    expect(
      computeAvailableSlots({
        date: '2027-03-01',
        settings: baseSettings(),
        now,
        localBookings: [],
        googleBusyIntervals: [],
      }),
    ).toEqual([])
  })
})
