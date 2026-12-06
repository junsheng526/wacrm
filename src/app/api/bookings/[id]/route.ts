import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  BookingError,
  cancelBooking,
  rescheduleBooking,
  updateBookingStatus,
} from '@/lib/bookings/service'
import type { BookingStatus } from '@/types'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const VALID_STATUSES: readonly BookingStatus[] = [
  'pending',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
] as const

interface PatchBookingBody {
  action?: unknown
  start_time?: unknown
  end_time?: unknown
  timezone?: unknown
  status?: unknown
  notes?: unknown
}

/**
 * PATCH /api/bookings/[id]
 *
 * Reschedule a booking (`start_time`) or update its status (`completed`,
 * `no_show`, `confirmed`, `cancelled`). Restricted to owner/admin/agent.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await requireRole('agent')
    const { id } = await context.params
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })
    }

    const body = (await request.json().catch(() => null)) as PatchBookingBody | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    if (
      body.notes !== undefined &&
      body.notes !== null &&
      typeof body.notes !== 'string'
    ) {
      return NextResponse.json(
        { error: 'notes must be a string or null' },
        { status: 400 },
      )
    }

    if (
      body.timezone !== undefined &&
      body.timezone !== null &&
      typeof body.timezone !== 'string'
    ) {
      return NextResponse.json(
        { error: 'timezone must be a string' },
        { status: 400 },
      )
    }

    if (typeof body.start_time === 'string' && body.start_time.trim()) {
      if (
        body.end_time !== undefined &&
        body.end_time !== null &&
        typeof body.end_time !== 'string'
      ) {
        return NextResponse.json(
          { error: 'end_time must be an ISO-8601 string' },
          { status: 400 },
        )
      }
      const booking = await rescheduleBooking({
        accountId: ctx.accountId,
        bookingId: id,
        newStartTime: body.start_time.trim(),
        newEndTime:
          typeof body.end_time === 'string' ? body.end_time.trim() : null,
        timezone:
          typeof body.timezone === 'string' ? body.timezone.trim() : null,
        notes:
          body.notes === null
            ? null
            : typeof body.notes === 'string'
              ? body.notes
              : undefined,
      })
      return NextResponse.json({ booking })
    }

    if (
      typeof body.status === 'string' &&
      (VALID_STATUSES as readonly string[]).includes(body.status)
    ) {
      const booking = await updateBookingStatus({
        accountId: ctx.accountId,
        bookingId: id,
        status: body.status as BookingStatus,
        notes:
          body.notes === null
            ? null
            : typeof body.notes === 'string'
              ? body.notes
              : undefined,
      })
      return NextResponse.json({ booking })
    }

    return NextResponse.json(
      { error: 'Provide start_time to reschedule or a valid status to update' },
      { status: 400 },
    )
  } catch (err) {
    if (err instanceof BookingError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/bookings/[id]
 *
 * Cancels the booking and removes the synced Google Calendar event.
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await requireRole('agent')
    const { id } = await context.params
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })
    }

    const booking = await cancelBooking({
      accountId: ctx.accountId,
      bookingId: id,
    })
    return NextResponse.json({ booking })
  } catch (err) {
    if (err instanceof BookingError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
