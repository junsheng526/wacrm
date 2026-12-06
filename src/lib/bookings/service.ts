import { supabaseAdmin } from '@/lib/ai/admin-client'
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  updateGoogleCalendarEvent,
} from '@/lib/google-calendar/client'
import type { Booking, BookingSource, BookingStatus } from '@/types'
import {
  isGoogleIntervalAvailable,
  loadBookingSettings,
} from './availability'
import {
  isValidBookingEmail,
  MAX_BOOKING_EMAIL_LENGTH,
  MAX_BOOKING_LOCATION_LENGTH,
  MAX_BOOKING_NAME_LENGTH,
  MAX_BOOKING_NOTES_LENGTH,
  MAX_BOOKING_PHONE_LENGTH,
  MAX_BOOKING_TITLE_LENGTH,
} from './defaults'
import { formatDateTimeInZone, isValidTimezone } from './timezone'

// ============================================================
// Unified Booking Service — shared by Staff Dashboard, Inbox,
// Public API, and AI Auto-Reply Tool Calls.
// ============================================================

export class BookingError extends Error {
  readonly status: number
  readonly code: string

  constructor(
    message: string,
    opts: { status?: number; code?: string } = {},
  ) {
    super(message)
    this.name = 'BookingError'
    this.status = opts.status ?? 400
    this.code = opts.code ?? 'booking_error'
  }
}

export interface CreateBookingInput {
  accountId: string
  contactId: string
  conversationId?: string | null
  assignedUserId?: string | null
  title: string
  customerName: string
  customerPhone?: string | null
  customerEmail?: string | null
  /** ISO-8601 start timestamp. */
  startTime: string
  /** Optional ISO-8601 end timestamp; defaults to startTime + slot_duration_minutes. */
  endTime?: string | null
  timezone?: string | null
  bookedBy?: BookingSource
  locationOrLink?: string | null
  notes?: string | null
  /** Skip strict availability check only when explicitly requested (default false). */
  skipAvailabilityCheck?: boolean
}

export interface RescheduleBookingInput {
  accountId: string
  bookingId: string
  newStartTime: string
  newEndTime?: string | null
  timezone?: string | null
  notes?: string | null
  /** Optional contact ownership guard (enforced by AI booking tools). */
  expectedContactId?: string | null
}

export interface CancelBookingInput {
  accountId: string
  bookingId: string
  reason?: string | null
  /** Optional contact ownership guard (enforced by AI booking tools). */
  expectedContactId?: string | null
}

function assertMaxLength(
  value: string | null | undefined,
  max: number,
  field: string,
): void {
  if (typeof value === 'string' && value.trim().length > max) {
    throw new BookingError(
      `${field} must be ${max} characters or fewer`,
      { status: 400, code: 'invalid_input' },
    )
  }
}

function mapRpcError(err: { message?: string } | null, fallbackMsg: string): BookingError {
  const msg = err?.message ?? ''
  if (msg.includes('slot_unavailable')) {
    return new BookingError(
      'The selected time slot is no longer available. Please choose another slot.',
      { status: 409, code: 'slot_unavailable' },
    )
  }
  if (msg.includes('booking_not_found')) {
    return new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }
  if (msg.includes('contact_not_found')) {
    return new BookingError('Contact not found in this workspace', {
      status: 404,
      code: 'contact_not_found',
    })
  }
  if (msg.includes('conversation_not_found')) {
    return new BookingError('Conversation not found in this workspace', {
      status: 404,
      code: 'conversation_not_found',
    })
  }
  if (msg.includes('invalid_assignee')) {
    return new BookingError('assigned_user_id must belong to this workspace', {
      status: 400,
      code: 'invalid_assignee',
    })
  }
  if (msg.includes('invalid_status:')) {
    const status = msg.split('invalid_status:')[1]?.trim() || 'unknown'
    return new BookingError(
      `Cannot reschedule a booking with status '${status}'`,
      { status: 400, code: 'invalid_status' },
    )
  }
  if (msg.includes('invalid_time')) {
    return new BookingError('end_time must be after start_time', {
      status: 400,
      code: 'invalid_time',
    })
  }
  return new BookingError(fallbackMsg, {
    status: 500,
    code: 'database_error',
  })
}

/**
 * Best-effort system activity log inside the WhatsApp conversation timeline.
 * Uses `sender_type = 'system'` so it never counts as an agent/AI reply in
 * analytics or triggers outbound WhatsApp delivery.
 */
async function logBookingActivity(args: {
  accountId: string
  contactId: string
  conversationId: string | null
  text: string
}): Promise<void> {
  try {
    const db = supabaseAdmin()
    let targetConversationId = args.conversationId

    if (!targetConversationId) {
      const { data: latestConv } = await db
        .from('conversations')
        .select('id')
        .eq('account_id', args.accountId)
        .eq('contact_id', args.contactId)
        .order('last_message_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      targetConversationId = (latestConv?.id as string | undefined) ?? null
    }

    if (!targetConversationId) return

    await db.from('messages').insert({
      conversation_id: targetConversationId,
      sender_type: 'system',
      content_type: 'text',
      content_text: args.text,
      status: 'sent',
    })
  } catch (err) {
    console.warn('[bookings] failed to log system activity message:', err)
  }
}

/**
 * Create a booking, sync it to Google Calendar (with Meet link + email
 * invite when configured), update newly captured contact details, and log
 * a system activity message in the conversation timeline.
 */
export async function createBooking(
  input: CreateBookingInput,
): Promise<Booking> {
  const db = supabaseAdmin()

  const startDate = new Date(input.startTime)
  if (Number.isNaN(startDate.getTime())) {
    throw new BookingError('Invalid start_time timestamp', {
      status: 400,
      code: 'invalid_time',
    })
  }

  assertMaxLength(input.title, MAX_BOOKING_TITLE_LENGTH, 'title')
  assertMaxLength(input.customerName, MAX_BOOKING_NAME_LENGTH, 'customer_name')
  assertMaxLength(input.customerPhone, MAX_BOOKING_PHONE_LENGTH, 'customer_phone')
  assertMaxLength(input.customerEmail, MAX_BOOKING_EMAIL_LENGTH, 'customer_email')
  assertMaxLength(input.locationOrLink, MAX_BOOKING_LOCATION_LENGTH, 'location_or_link')
  assertMaxLength(input.notes, MAX_BOOKING_NOTES_LENGTH, 'notes')

  const rawEmail = input.customerEmail?.trim() || ''
  if (rawEmail && !isValidBookingEmail(rawEmail)) {
    throw new BookingError('Invalid customer_email address', {
      status: 400,
      code: 'invalid_email',
    })
  }

  const rawTimezone = input.timezone?.trim() || ''
  if (rawTimezone && !isValidTimezone(rawTimezone)) {
    throw new BookingError('Invalid IANA timezone', {
      status: 400,
      code: 'invalid_timezone',
    })
  }

  // Verify contact belongs to this account
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, name, phone, email')
    .eq('id', input.contactId)
    .eq('account_id', input.accountId)
    .maybeSingle()

  if (contactErr || !contact) {
    throw new BookingError('Contact not found in this workspace', {
      status: 404,
      code: 'contact_not_found',
    })
  }

  // Verify conversation belongs to this account if supplied
  if (input.conversationId) {
    const { data: conv } = await db
      .from('conversations')
      .select('id')
      .eq('id', input.conversationId)
      .eq('account_id', input.accountId)
      .maybeSingle()
    if (!conv) {
      throw new BookingError('Conversation not found in this workspace', {
        status: 404,
        code: 'conversation_not_found',
      })
    }
  }

  // Verify assigned_user_id belongs to this account if supplied
  if (input.assignedUserId) {
    const { data: member } = await db
      .from('profiles')
      .select('user_id')
      .eq('user_id', input.assignedUserId)
      .eq('account_id', input.accountId)
      .maybeSingle()
    if (!member) {
      throw new BookingError('assigned_user_id must belong to this workspace', {
        status: 400,
        code: 'invalid_assignee',
      })
    }
  }

  const settings = await loadBookingSettings(input.accountId)
  const timezone = rawTimezone || settings.timezone

  const endDate = input.endTime
    ? new Date(input.endTime)
    : new Date(startDate.getTime() + settings.slot_duration_minutes * 60 * 1000)

  if (
    Number.isNaN(endDate.getTime()) ||
    endDate.getTime() <= startDate.getTime()
  ) {
    throw new BookingError('end_time must be after start_time', {
      status: 400,
      code: 'invalid_time',
    })
  }

  const startTimeIso = startDate.toISOString()
  const endTimeIso = endDate.toISOString()

  if (!input.skipAvailabilityCheck) {
    const googleFree = await isGoogleIntervalAvailable({
      accountId: input.accountId,
      startTimeIso,
      endTimeIso,
    })
    if (!googleFree) {
      throw new BookingError(
        'The selected time slot is no longer available. Please choose another slot.',
        { status: 409, code: 'slot_unavailable' },
      )
    }
  }

  const customerName =
    input.customerName.trim() || (contact.name as string | null) || 'Customer'
  const customerPhone =
    input.customerPhone?.trim() || (contact.phone as string | null) || null
  const customerEmail =
    rawEmail || (contact.email as string | null) || null
  const title = input.title.trim() || `Appointment with ${customerName}`
  const initialLocation =
    input.locationOrLink?.trim() || settings.default_location_or_link || null
  const cleanNotes = input.notes?.trim() || null

  // Reserve capacity + insert atomically under per-account advisory lock
  // BEFORE creating the external Google Calendar event to prevent TOCTOU
  // double-booking races.
  const { data: reservedData, error: reserveErr } = await db.rpc(
    'create_booking_atomic',
    {
      p_account_id: input.accountId,
      p_contact_id: input.contactId,
      p_conversation_id: input.conversationId ?? null,
      p_assigned_user_id: input.assignedUserId ?? null,
      p_title: title,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_customer_email: customerEmail,
      p_start_time: startTimeIso,
      p_end_time: endTimeIso,
      p_timezone: timezone,
      p_booked_by: input.bookedBy ?? 'staff',
      p_location_or_link: initialLocation,
      p_notes: cleanNotes,
      p_skip_availability_check: Boolean(input.skipAvailabilityCheck),
    },
  )

  if (reserveErr || !reservedData) {
    if (reserveErr && !reserveErr.message?.includes('slot_unavailable')) {
      console.error('[bookings] create_booking_atomic failed:', reserveErr)
    }
    throw mapRpcError(reserveErr, 'Failed to save booking')
  }

  let savedBooking = reservedData as Booking

  const descriptionParts = [
    `Customer: ${customerName}`,
    customerPhone ? `Phone: ${customerPhone}` : null,
    customerEmail ? `Email: ${customerEmail}` : null,
    cleanNotes ? `Notes: ${cleanNotes}` : null,
  ].filter(Boolean)

  // Sync to Google Calendar (gracefully returns null if not connected or transient failure)
  const gcalResult = await createGoogleCalendarEvent(input.accountId, {
    title,
    description: descriptionParts.join('\n'),
    startTime: startTimeIso,
    endTime: endTimeIso,
    timezone,
    customerName,
    customerEmail,
    location: initialLocation,
  })

  const meetLink = gcalResult?.meetLink ?? null
  if (gcalResult) {
    const syncedLocation = meetLink || initialLocation
    const { data: synced } = await db
      .from('bookings')
      .update({
        google_event_id: gcalResult.googleEventId,
        meet_link: meetLink,
        location_or_link: syncedLocation,
      })
      .eq('id', savedBooking.id)
      .eq('account_id', input.accountId)
      .select('*')
      .maybeSingle()

    if (synced) {
      savedBooking = synced as Booking
    } else {
      savedBooking = {
        ...savedBooking,
        google_event_id: gcalResult.googleEventId,
        meet_link: meetLink,
        location_or_link: syncedLocation,
      }
    }
  }

  // Update contact email/name if newly captured
  const contactPatch: Record<string, string> = {}
  if (rawEmail && (!contact.email || contact.email !== rawEmail)) {
    contactPatch.email = rawEmail
  }
  if (input.customerName.trim() && !contact.name) {
    contactPatch.name = input.customerName.trim()
  }
  if (Object.keys(contactPatch).length > 0) {
    await db
      .from('contacts')
      .update(contactPatch)
      .eq('id', input.contactId)
      .eq('account_id', input.accountId)
  }

  const whenLabel = formatDateTimeInZone(startTimeIso, timezone)
  const meetNote = meetLink ? ` • Meet: ${meetLink}` : ''
  await logBookingActivity({
    accountId: input.accountId,
    contactId: input.contactId,
    conversationId: input.conversationId ?? null,
    text: `📅 Appointment booked: ${title} (${whenLabel})${meetNote}`,
  })

  return savedBooking
}

/**
 * Reschedule an existing booking to a new time slot and sync the update
 * back to Google Calendar.
 */
export async function rescheduleBooking(
  input: RescheduleBookingInput,
): Promise<Booking> {
  const db = supabaseAdmin()

  assertMaxLength(input.notes, MAX_BOOKING_NOTES_LENGTH, 'notes')
  const rawTimezone = input.timezone?.trim() || ''
  if (rawTimezone && !isValidTimezone(rawTimezone)) {
    throw new BookingError('Invalid IANA timezone', {
      status: 400,
      code: 'invalid_timezone',
    })
  }

  const { data: existing, error: fetchErr } = await db
    .from('bookings')
    .select('*')
    .eq('id', input.bookingId)
    .eq('account_id', input.accountId)
    .maybeSingle()

  if (fetchErr || !existing) {
    throw new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }

  const booking = existing as Booking
  if (
    input.expectedContactId &&
    booking.contact_id !== input.expectedContactId
  ) {
    throw new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }

  if (booking.status === 'cancelled' || booking.status === 'completed') {
    throw new BookingError(
      `Cannot reschedule a booking with status '${booking.status}'`,
      { status: 400, code: 'invalid_status' },
    )
  }

  const newStart = new Date(input.newStartTime)
  if (Number.isNaN(newStart.getTime())) {
    throw new BookingError('Invalid new start_time', {
      status: 400,
      code: 'invalid_time',
    })
  }

  const originalDurationMs = Math.max(
    new Date(booking.end_time).getTime() -
      new Date(booking.start_time).getTime(),
    15 * 60 * 1000,
  )
  const newEnd = input.newEndTime
    ? new Date(input.newEndTime)
    : new Date(newStart.getTime() + originalDurationMs)

  if (Number.isNaN(newEnd.getTime()) || newEnd.getTime() <= newStart.getTime()) {
    throw new BookingError('new end_time must be after start_time', {
      status: 400,
      code: 'invalid_time',
    })
  }

  const newStartIso = newStart.toISOString()
  const newEndIso = newEnd.toISOString()
  const timezone = rawTimezone || booking.timezone

  const googleFree = await isGoogleIntervalAvailable({
    accountId: input.accountId,
    startTimeIso: newStartIso,
    endTimeIso: newEndIso,
  })
  if (!googleFree) {
    throw new BookingError(
      'The requested new time slot is not available. Please choose another time.',
      { status: 409, code: 'slot_unavailable' },
    )
  }

  const { data: rescheduledData, error: rpcErr } = await db.rpc(
    'reschedule_booking_atomic',
    {
      p_account_id: input.accountId,
      p_booking_id: booking.id,
      p_new_start_time: newStartIso,
      p_new_end_time: newEndIso,
      p_timezone: timezone,
      p_update_notes: input.notes !== undefined,
      p_notes: input.notes ?? null,
      p_expected_contact_id: input.expectedContactId ?? null,
    },
  )

  if (rpcErr || !rescheduledData) {
    if (rpcErr && !rpcErr.message?.includes('slot_unavailable')) {
      console.error('[bookings] reschedule_booking_atomic failed:', rpcErr)
    }
    throw mapRpcError(rpcErr, 'Failed to reschedule booking')
  }

  let savedBooking = rescheduledData as Booking

  const updatedNotes = savedBooking.notes
  const eventPayload = {
    title: savedBooking.title,
    description: [
      `Customer: ${savedBooking.customer_name}`,
      savedBooking.customer_phone ? `Phone: ${savedBooking.customer_phone}` : null,
      savedBooking.customer_email ? `Email: ${savedBooking.customer_email}` : null,
      updatedNotes ? `Notes: ${updatedNotes}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
    startTime: newStartIso,
    endTime: newEndIso,
    timezone,
    customerName: savedBooking.customer_name,
    customerEmail: savedBooking.customer_email,
    location: savedBooking.location_or_link,
  }

  let syncPatch: Record<string, string | null> | null = null

  if (savedBooking.google_event_id) {
    const updatedEvent = await updateGoogleCalendarEvent(
      input.accountId,
      savedBooking.google_event_id,
      eventPayload,
    )
    if (updatedEvent && 'notFound' in updatedEvent && updatedEvent.notFound) {
      // Stale event deleted externally in Google Calendar — clear or recreate.
      const fallbackLoc =
        savedBooking.location_or_link === savedBooking.meet_link
          ? null
          : savedBooking.location_or_link
      const recreated = await createGoogleCalendarEvent(
        input.accountId,
        eventPayload,
      )
      if (recreated) {
        syncPatch = {
          google_event_id: recreated.googleEventId,
          meet_link: recreated.meetLink,
          location_or_link: recreated.meetLink || fallbackLoc,
        }
      } else {
        syncPatch = {
          google_event_id: null,
          meet_link: null,
          location_or_link: fallbackLoc,
        }
      }
    } else if (
      updatedEvent &&
      !('notFound' in updatedEvent) &&
      updatedEvent.meetLink &&
      updatedEvent.meetLink !== savedBooking.meet_link
    ) {
      syncPatch = {
        meet_link: updatedEvent.meetLink,
        location_or_link: updatedEvent.meetLink,
      }
    }
  } else {
    const createdEvent = await createGoogleCalendarEvent(
      input.accountId,
      eventPayload,
    )
    if (createdEvent) {
      syncPatch = {
        google_event_id: createdEvent.googleEventId,
        meet_link: createdEvent.meetLink ?? savedBooking.meet_link,
        location_or_link:
          createdEvent.meetLink || savedBooking.location_or_link,
      }
    }
  }

  if (syncPatch) {
    const { data: synced } = await db
      .from('bookings')
      .update(syncPatch)
      .eq('id', savedBooking.id)
      .eq('account_id', input.accountId)
      .select('*')
      .maybeSingle()

    if (synced) {
      savedBooking = synced as Booking
    } else {
      savedBooking = { ...savedBooking, ...syncPatch }
    }
  }

  const whenLabel = formatDateTimeInZone(newStartIso, timezone)
  await logBookingActivity({
    accountId: input.accountId,
    contactId: savedBooking.contact_id,
    conversationId: savedBooking.conversation_id,
    text: `📅 Appointment rescheduled: ${savedBooking.title} → ${whenLabel}`,
  })

  return savedBooking
}

/**
 * Cancel a booking and remove its linked event from Google Calendar.
 */
export async function cancelBooking(
  input: CancelBookingInput,
): Promise<Booking> {
  const db = supabaseAdmin()

  assertMaxLength(input.reason, MAX_BOOKING_NOTES_LENGTH, 'reason')

  const { data: existing, error: fetchErr } = await db
    .from('bookings')
    .select('*')
    .eq('id', input.bookingId)
    .eq('account_id', input.accountId)
    .maybeSingle()

  if (fetchErr || !existing) {
    throw new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }

  const booking = existing as Booking
  if (
    input.expectedContactId &&
    booking.contact_id !== input.expectedContactId
  ) {
    throw new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }

  if (booking.status === 'cancelled') {
    return booking
  }

  if (booking.google_event_id) {
    await deleteGoogleCalendarEvent(input.accountId, booking.google_event_id)
  }

  const notes = input.reason?.trim()
    ? [booking.notes, `Cancellation reason: ${input.reason.trim()}`]
        .filter(Boolean)
        .join('\n')
    : booking.notes

  const { data: updated, error: updateErr } = await db
    .from('bookings')
    .update({
      status: 'cancelled',
      notes,
    })
    .eq('id', booking.id)
    .eq('account_id', input.accountId)
    .select('*')
    .single()

  if (updateErr || !updated) {
    console.error('[bookings] cancel update failed:', updateErr)
    throw new BookingError('Failed to cancel booking', {
      status: 500,
      code: 'update_failed',
    })
  }

  const whenLabel = formatDateTimeInZone(booking.start_time, booking.timezone)
  await logBookingActivity({
    accountId: input.accountId,
    contactId: booking.contact_id,
    conversationId: booking.conversation_id,
    text: `❌ Appointment cancelled: ${booking.title} (${whenLabel})`,
  })

  return updated as Booking
}

/**
 * Update a booking's status (complete / no_show / confirmed / pending / cancelled).
 */
export async function updateBookingStatus(args: {
  accountId: string
  bookingId: string
  status: BookingStatus
  notes?: string | null
}): Promise<Booking> {
  assertMaxLength(args.notes, MAX_BOOKING_NOTES_LENGTH, 'notes')
  if (args.status === 'cancelled') {
    return cancelBooking({
      accountId: args.accountId,
      bookingId: args.bookingId,
      reason: args.notes,
    })
  }

  const db = supabaseAdmin()
  const patch: Record<string, unknown> = { status: args.status }
  if (args.notes !== undefined) {
    patch.notes = args.notes?.trim() || null
  }

  const { data: updated, error } = await db
    .from('bookings')
    .update(patch)
    .eq('id', args.bookingId)
    .eq('account_id', args.accountId)
    .select('*')
    .maybeSingle()

  if (error || !updated) {
    throw new BookingError('Booking not found', {
      status: 404,
      code: 'not_found',
    })
  }

  return updated as Booking
}
