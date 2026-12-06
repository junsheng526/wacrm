import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { BookingError, createBooking } from '@/lib/bookings/service'
import type { Booking } from '@/types'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VALID_TABS = new Set(['upcoming', 'past', 'cancelled', 'all'])

/**
 * GET /api/bookings
 *
 * Lists bookings for the caller's workspace (viewer+).
 * Query params:
 *   - tab: 'upcoming' | 'past' | 'cancelled' | 'all'
 *   - contactId: UUID
 *   - from / to: ISO timestamps
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await getCurrentAccount()
    const url = new URL(request.url)
    const tab = url.searchParams.get('tab') ?? 'upcoming'
    const contactId = url.searchParams.get('contactId')?.trim()
    const from = url.searchParams.get('from')?.trim()
    const to = url.searchParams.get('to')?.trim()

    if (!VALID_TABS.has(tab)) {
      return NextResponse.json(
        { error: 'Invalid tab parameter' },
        { status: 400 },
      )
    }

    if (contactId && !UUID_RE.test(contactId)) {
      return NextResponse.json(
        { error: 'Invalid contactId' },
        { status: 400 },
      )
    }

    let fromIso: string | null = null
    if (from) {
      const fromDate = new Date(from)
      if (Number.isNaN(fromDate.getTime())) {
        return NextResponse.json(
          { error: 'Invalid `from` timestamp' },
          { status: 400 },
        )
      }
      fromIso = fromDate.toISOString()
    }

    let toIso: string | null = null
    if (to) {
      const toDate = new Date(to)
      if (Number.isNaN(toDate.getTime())) {
        return NextResponse.json(
          { error: 'Invalid `to` timestamp' },
          { status: 400 },
        )
      }
      toIso = toDate.toISOString()
    }

    let query = ctx.supabase
      .from('bookings')
      .select(
        '*, contact:contacts(id, name, phone, email, avatar_url)',
      )
      .eq('account_id', ctx.accountId)

    if (contactId) {
      query = query.eq('contact_id', contactId)
    }

    const nowIso = new Date().toISOString()
    if (tab === 'upcoming') {
      query = query
        .in('status', ['pending', 'confirmed'])
        .gte('end_time', nowIso)
        .order('start_time', { ascending: true })
    } else if (tab === 'past') {
      query = query
        .or(`status.in.(completed,no_show),and(status.in.(pending,confirmed),end_time.lt.${nowIso})`)
        .order('start_time', { ascending: false })
    } else if (tab === 'cancelled') {
      query = query
        .eq('status', 'cancelled')
        .order('start_time', { ascending: false })
    } else {
      query = query.order('start_time', { ascending: true })
    }

    if (fromIso) {
      query = query.gte('start_time', fromIso)
    }
    if (toIso) {
      query = query.lte('start_time', toIso)
    }

    const { data, error } = await query.limit(200)
    if (error) {
      console.error('[api/bookings] list failed:', error)
      return NextResponse.json(
        { error: 'Failed to load bookings' },
        { status: 500 },
      )
    }

    return NextResponse.json({ bookings: (data ?? []) as Booking[] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

interface CreateBookingBody {
  contact_id?: unknown
  conversation_id?: unknown
  assigned_user_id?: unknown
  title?: unknown
  customer_name?: unknown
  customer_phone?: unknown
  customer_email?: unknown
  start_time?: unknown
  end_time?: unknown
  timezone?: unknown
  location_or_link?: unknown
  notes?: unknown
}

/**
 * POST /api/bookings
 *
 * Creates a booking (owner/admin/agent), verifies real-time availability
 * across Postgres + Google Calendar, and creates the Google Calendar event.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireRole('agent')
    const body = (await request.json().catch(() => null)) as CreateBookingBody | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const contactId =
      typeof body.contact_id === 'string' ? body.contact_id.trim() : ''
    if (!UUID_RE.test(contactId)) {
      return NextResponse.json(
        { error: 'Valid contact_id is required' },
        { status: 400 },
      )
    }

    const startTime =
      typeof body.start_time === 'string' ? body.start_time.trim() : ''
    if (!startTime) {
      return NextResponse.json(
        { error: 'start_time is required' },
        { status: 400 },
      )
    }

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

    let conversationId: string | null = null
    if (body.conversation_id !== undefined && body.conversation_id !== null) {
      if (
        typeof body.conversation_id !== 'string' ||
        !UUID_RE.test(body.conversation_id.trim())
      ) {
        return NextResponse.json(
          { error: 'Invalid conversation_id' },
          { status: 400 },
        )
      }
      conversationId = body.conversation_id.trim()
    }

    let assignedUserId: string | null = ctx.userId
    if (body.assigned_user_id !== undefined) {
      if (body.assigned_user_id === null) {
        assignedUserId = null
      } else if (
        typeof body.assigned_user_id !== 'string' ||
        !UUID_RE.test(body.assigned_user_id.trim())
      ) {
        return NextResponse.json(
          { error: 'Invalid assigned_user_id' },
          { status: 400 },
        )
      } else {
        assignedUserId = body.assigned_user_id.trim()
      }
    }

    for (const [field, val] of [
      ['title', body.title],
      ['customer_name', body.customer_name],
      ['customer_phone', body.customer_phone],
      ['customer_email', body.customer_email],
      ['timezone', body.timezone],
      ['location_or_link', body.location_or_link],
      ['notes', body.notes],
    ] as const) {
      if (val !== undefined && val !== null && typeof val !== 'string') {
        return NextResponse.json(
          { error: `${field} must be a string` },
          { status: 400 },
        )
      }
    }

    const booking = await createBooking({
      accountId: ctx.accountId,
      contactId,
      conversationId,
      assignedUserId,
      title: typeof body.title === 'string' ? body.title : '',
      customerName:
        typeof body.customer_name === 'string' ? body.customer_name : '',
      customerPhone:
        typeof body.customer_phone === 'string' ? body.customer_phone : null,
      customerEmail:
        typeof body.customer_email === 'string' ? body.customer_email : null,
      startTime,
      endTime: typeof body.end_time === 'string' ? body.end_time : null,
      timezone: typeof body.timezone === 'string' ? body.timezone : null,
      bookedBy: 'staff',
      locationOrLink:
        typeof body.location_or_link === 'string'
          ? body.location_or_link
          : null,
      notes: typeof body.notes === 'string' ? body.notes : null,
    })

    return NextResponse.json({ booking }, { status: 201 })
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
