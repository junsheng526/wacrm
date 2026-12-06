import type { AiToolDefinition, AiToolExecutor } from '@/lib/ai/types'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import type {
  BookingSettings,
  GoogleCalendarConnectionSummary,
} from '@/types'
import { getAvailableSlots, loadBookingSettings } from './availability'
import {
  BookingError,
  cancelBooking,
  createBooking,
  rescheduleBooking,
} from './service'
import {
  addDaysToDateString,
  formatDateTimeInZone,
  getZonedDateString,
  getZonedTimeString,
  getZonedWeekdayName,
  isValidDateString,
  isValidTimeString,
  zonedDateTimeToUtc,
} from './timezone'

// ============================================================
// AI Auto-Reply Booking Tools (OpenAI + Anthropic compatible)
// ============================================================

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const BOOKING_AI_TOOLS: AiToolDefinition[] = [
  {
    name: 'get_available_booking_slots',
    description:
      'Check real-time available appointment/call time slots for a given date in the workspace timezone (accounting for both CRM bookings and live Google Calendar availability).',
    parameters: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description:
            'Target date in YYYY-MM-DD format (or "today" / "tomorrow") in the workspace timezone.',
        },
      },
      required: ['date'],
    },
  },
  {
    name: 'create_customer_booking',
    description:
      'Book an appointment or call for the customer at an available slot. Automatically creates a Google Calendar event, Google Meet link, and sends a calendar email invite when email is provided.',
    parameters: {
      type: 'object',
      properties: {
        customer_name: {
          type: 'string',
          description: 'Customer full name.',
        },
        date: {
          type: 'string',
          description:
            'Appointment date in YYYY-MM-DD format (in the workspace timezone).',
        },
        start_time: {
          type: 'string',
          description:
            'Appointment start time in 24-hour HH:mm format (workspace timezone) or full ISO-8601 timestamp from get_available_booking_slots.',
        },
        customer_email: {
          type: 'string',
          description:
            'Customer email address for sending the Google Calendar invite and Meet link.',
        },
        customer_phone: {
          type: 'string',
          description: 'Optional customer phone number.',
        },
        title: {
          type: 'string',
          description: 'Optional short appointment title or topic.',
        },
        notes: {
          type: 'string',
          description: 'Optional notes or agenda for the appointment.',
        },
      },
      required: ['customer_name', 'date', 'start_time'],
    },
  },
  {
    name: 'cancel_or_reschedule_booking',
    description:
      'Cancel or reschedule an existing upcoming appointment for this customer. If booking_id is omitted, applies to their next upcoming appointment.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['cancel', 'reschedule'],
          description: 'Whether to cancel or reschedule the appointment.',
        },
        booking_id: {
          type: 'string',
          description: 'Optional UUID of the specific booking.',
        },
        new_date: {
          type: 'string',
          description:
            'Required when action is "reschedule". New date in YYYY-MM-DD format.',
        },
        new_start_time: {
          type: 'string',
          description:
            'Required when action is "reschedule". New start time in 24-hour HH:mm format or ISO-8601 timestamp.',
        },
        reason: {
          type: 'string',
          description: 'Optional reason for cancelling or rescheduling.',
        },
      },
      required: ['action'],
    },
  },
]

/**
 * Resolve `"today"`, `"tomorrow"`, or `"YYYY-MM-DD"` relative to `now` in
 * the workspace timezone.
 */
export function resolveDateInput(
  rawDate: string,
  timeZone: string,
  now: Date = new Date(),
): string | null {
  const cleaned = rawDate.trim().toLowerCase()
  const todayStr = getZonedDateString(now, timeZone)
  if (cleaned === 'today') return todayStr
  if (cleaned === 'tomorrow') return addDaysToDateString(todayStr, 1)
  if (isValidDateString(cleaned)) return cleaned
  return null
}

/**
 * Resolve `date` + `start_time` (either `HH:mm` or full ISO-8601) into an
 * ISO-8601 UTC timestamp.
 */
export function resolveStartTimeIso(
  dateInput: string,
  startTimeInput: string,
  timeZone: string,
  now: Date = new Date(),
): string | null {
  const trimmedTime = startTimeInput.trim()
  // Full ISO timestamp already provided (e.g. returned from get_available_booking_slots)
  if (trimmedTime.includes('T')) {
    const parsed = new Date(trimmedTime)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
  }

  const resolvedDate = resolveDateInput(dateInput, timeZone, now)
  if (!resolvedDate) return null

  const normalizedTime = trimmedTime.length === 4 ? `0${trimmedTime}` : trimmedTime
  if (!isValidTimeString(normalizedTime)) return null

  return zonedDateTimeToUtc(resolvedDate, normalizedTime, timeZone).toISOString()
}

/**
 * Build the system prompt section that teaches the AI about the current
 * local date/time/timezone and how to use the booking tools.
 */
export function buildBookingSystemPromptSection(args: {
  settings: BookingSettings
  googleConnection: GoogleCalendarConnectionSummary | null
  now?: Date
}): string {
  const { settings, googleConnection, now = new Date() } = args
  const tz = settings.timezone
  const currentDate = getZonedDateString(now, tz)
  const currentTime = getZonedTimeString(now, tz)
  const weekday = getZonedWeekdayName(now, tz)

  const gcalActive = googleConnection?.status === 'active'
  const invitesEnabled = Boolean(
    gcalActive && googleConnection?.send_guest_invites,
  )
  const meetEnabled = Boolean(gcalActive && googleConnection?.auto_create_meet)

  const lines: string[] = [
    `Appointment Booking Capabilities:`,
    `- Current date and time in workspace timezone (${tz}): ${weekday}, ${currentDate} ${currentTime}.`,
    `- Standard appointment duration: ${settings.slot_duration_minutes} minutes.`,
    `- You have tools to check real-time availability (\`get_available_booking_slots\`), book appointments (\`create_customer_booking\`), and cancel or reschedule existing appointments (\`cancel_or_reschedule_booking\`).`,
    `- Always call \`get_available_booking_slots\` before suggesting or confirming times. Never invent available slots.`,
  ]

  if (invitesEnabled) {
    lines.push(
      `- Google Calendar email invites are enabled. Before calling \`create_customer_booking\`, politely ask the customer for their email address (if you don't already have it in the conversation) so they receive the calendar invite${meetEnabled ? ' and Google Meet link' : ''}.`,
    )
  }

  if (meetEnabled) {
    lines.push(
      `- When \`create_customer_booking\` returns a \`meet_link\`, include the Google Meet link clearly in your confirmation message to the customer.`,
    )
  }

  return lines.join('\n')
}

/**
 * Create a tenant-scoped tool executor bound to the active WhatsApp
 * conversation and contact.
 */
export function createBookingToolExecutor(context: {
  accountId: string
  contactId: string
  conversationId: string
}): AiToolExecutor {
  const { accountId, contactId, conversationId } = context

  return async (
    name: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const settings = await loadBookingSettings(accountId)

    try {
      if (name === 'get_available_booking_slots') {
        const rawDate = typeof input.date === 'string' ? input.date : ''
        const resolvedDate = resolveDateInput(rawDate, settings.timezone)
        if (!resolvedDate) {
          return {
            ok: false,
            error:
              'Invalid date format. Please provide date as YYYY-MM-DD (or "today"/"tomorrow").',
          }
        }
        const result = await getAvailableSlots({
          accountId,
          date: resolvedDate,
        })
        return {
          ok: true,
          date: result.date,
          timezone: result.timezone,
          slot_duration_minutes: result.slotDurationMinutes,
          available_slots: result.slots.map((s) => ({
            time: s.label,
            start_iso: s.start,
            end_iso: s.end,
          })),
        }
      }

      if (name === 'create_customer_booking') {
        const customerName =
          typeof input.customer_name === 'string'
            ? input.customer_name.trim()
            : ''
        const rawDate = typeof input.date === 'string' ? input.date : ''
        const rawStartTime =
          typeof input.start_time === 'string' ? input.start_time : ''

        const startTimeIso = resolveStartTimeIso(
          rawDate,
          rawStartTime,
          settings.timezone,
        )
        if (!startTimeIso) {
          return {
            ok: false,
            error:
              'Invalid date or start_time. Use YYYY-MM-DD and 24-hour HH:mm (or an ISO timestamp from get_available_booking_slots).',
          }
        }

        const slotDate = getZonedDateString(
          new Date(startTimeIso),
          settings.timezone,
        )
        const availability = await getAvailableSlots({
          accountId,
          date: slotDate,
        })
        if (!availability.enabled) {
          return {
            ok: false,
            code: 'bookings_disabled',
            error: 'Appointment booking is currently disabled.',
          }
        }
        const matchedSlot = availability.slots.find(
          (s) => s.start === startTimeIso,
        )
        if (!matchedSlot) {
          return {
            ok: false,
            code: 'slot_unavailable',
            error:
              'The requested time is not an available slot (must be within working hours, advance notice window, and unbooked). Please select from available_slots.',
            date: availability.date,
            timezone: availability.timezone,
            available_slots: availability.slots.map((s) => ({
              time: s.label,
              start_iso: s.start,
              end_iso: s.end,
            })),
          }
        }

        const booking = await createBooking({
          accountId,
          contactId,
          conversationId,
          customerName,
          customerEmail:
            typeof input.customer_email === 'string'
              ? input.customer_email.trim() || null
              : null,
          customerPhone:
            typeof input.customer_phone === 'string'
              ? input.customer_phone.trim() || null
              : null,
          title:
            typeof input.title === 'string' && input.title.trim()
              ? input.title.trim()
              : customerName
                ? `Appointment with ${customerName}`
                : '',
          notes:
            typeof input.notes === 'string' ? input.notes.trim() || null : null,
          startTime: startTimeIso,
          endTime: matchedSlot.end,
          timezone: settings.timezone,
          bookedBy: 'ai',
        })

        return {
          ok: true,
          booking_id: booking.id,
          title: booking.title,
          start_time: booking.start_time,
          end_time: booking.end_time,
          formatted_time: formatDateTimeInZone(
            booking.start_time,
            booking.timezone,
          ),
          timezone: booking.timezone,
          meet_link: booking.meet_link,
          location_or_link: booking.location_or_link,
          google_calendar_synced: Boolean(booking.google_event_id),
        }
      }

      if (name === 'cancel_or_reschedule_booking') {
        const action =
          input.action === 'cancel' || input.action === 'reschedule'
            ? input.action
            : null
        if (!action) {
          return { ok: false, error: 'action must be "cancel" or "reschedule"' }
        }

        const db = supabaseAdmin()
        let bookingId =
          typeof input.booking_id === 'string' ? input.booking_id.trim() : ''

        if (bookingId) {
          if (!UUID_RE.test(bookingId)) {
            return {
              ok: false,
              error: 'Invalid booking_id.',
            }
          }
          const { data: ownedBooking } = await db
            .from('bookings')
            .select('id')
            .eq('id', bookingId)
            .eq('account_id', accountId)
            .eq('contact_id', contactId)
            .maybeSingle()

          if (!ownedBooking) {
            return {
              ok: false,
              error: 'No matching appointment found for this customer.',
            }
          }
        } else {
          const { data: nextBooking } = await db
            .from('bookings')
            .select('id')
            .eq('account_id', accountId)
            .eq('contact_id', contactId)
            .in('status', ['pending', 'confirmed'])
            .gte('end_time', new Date().toISOString())
            .order('start_time', { ascending: true })
            .limit(1)
            .maybeSingle()

          bookingId = (nextBooking?.id as string | undefined) ?? ''
        }

        if (!bookingId) {
          return {
            ok: false,
            error: 'No upcoming appointment found for this customer.',
          }
        }

        if (action === 'cancel') {
          const cancelled = await cancelBooking({
            accountId,
            bookingId,
            expectedContactId: contactId,
            reason:
              typeof input.reason === 'string' ? input.reason.trim() : null,
          })
          return {
            ok: true,
            action: 'cancelled',
            booking_id: cancelled.id,
            title: cancelled.title,
            previous_time: formatDateTimeInZone(
              cancelled.start_time,
              cancelled.timezone,
            ),
          }
        }

        const newDate = typeof input.new_date === 'string' ? input.new_date : ''
        const newStart =
          typeof input.new_start_time === 'string' ? input.new_start_time : ''
        const newStartIso = resolveStartTimeIso(
          newDate,
          newStart,
          settings.timezone,
        )
        if (!newStartIso) {
          return {
            ok: false,
            error:
              'Rescheduling requires valid new_date (YYYY-MM-DD) and new_start_time (HH:mm or ISO).',
          }
        }

        const slotDate = getZonedDateString(
          new Date(newStartIso),
          settings.timezone,
        )
        const availability = await getAvailableSlots({
          accountId,
          date: slotDate,
          excludeBookingId: bookingId,
        })
        if (!availability.enabled) {
          return {
            ok: false,
            code: 'bookings_disabled',
            error: 'Appointment booking is currently disabled.',
          }
        }
        const matchedSlot = availability.slots.find(
          (s) => s.start === newStartIso,
        )
        if (!matchedSlot) {
          return {
            ok: false,
            code: 'slot_unavailable',
            error:
              'The requested new time is not an available slot (must be within working hours, advance notice window, and unbooked). Please select from available_slots.',
            date: availability.date,
            timezone: availability.timezone,
            available_slots: availability.slots.map((s) => ({
              time: s.label,
              start_iso: s.start,
              end_iso: s.end,
            })),
          }
        }

        const updated = await rescheduleBooking({
          accountId,
          bookingId,
          expectedContactId: contactId,
          newStartTime: newStartIso,
          newEndTime: matchedSlot.end,
          timezone: settings.timezone,
        })
        return {
          ok: true,
          action: 'rescheduled',
          booking_id: updated.id,
          title: updated.title,
          start_time: updated.start_time,
          end_time: updated.end_time,
          formatted_time: formatDateTimeInZone(
            updated.start_time,
            updated.timezone,
          ),
          timezone: updated.timezone,
          meet_link: updated.meet_link,
        }
      }

      return { ok: false, error: `Unknown tool: ${name}` }
    } catch (err) {
      if (err instanceof BookingError) {
        return { ok: false, code: err.code, error: err.message }
      }
      console.error(`[bookings/ai-tools] ${name} failed:`, err)
      return {
        ok: false,
        error: 'Unable to complete the booking action right now.',
      }
    }
  }
}
