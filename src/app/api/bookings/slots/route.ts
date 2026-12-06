import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { getAvailableSlots } from '@/lib/bookings/availability'
import { isValidDateString } from '@/lib/bookings/timezone'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/bookings/slots?date=YYYY-MM-DD&excludeBookingId=<uuid>
 *
 * Returns real-time available booking slots for the caller's workspace,
 * merging local Postgres bookings and Google Calendar FreeBusy blocks.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await getCurrentAccount()
    const url = new URL(request.url)
    const date = url.searchParams.get('date')?.trim() ?? ''
    const excludeBookingId = url.searchParams.get('excludeBookingId')?.trim()

    if (!isValidDateString(date)) {
      return NextResponse.json(
        { error: 'Query parameter `date` must be in YYYY-MM-DD format' },
        { status: 400 },
      )
    }

    if (excludeBookingId && !UUID_RE.test(excludeBookingId)) {
      return NextResponse.json(
        { error: 'Invalid excludeBookingId' },
        { status: 400 },
      )
    }

    const result = await getAvailableSlots({
      accountId: ctx.accountId,
      date,
      excludeBookingId: excludeBookingId || undefined,
    })

    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
