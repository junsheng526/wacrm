import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  createGoogleCalendarEvent: vi.fn(),
  deleteGoogleCalendarEvent: vi.fn(),
  updateGoogleCalendarEvent: vi.fn(),
  getGoogleBusyIntervals: vi.fn(),
  insertedBookings: [] as Record<string, unknown>[],
  insertedMessages: [] as Record<string, unknown>[],
  contactUpdates: [] as Record<string, unknown>[],
  localBookings: [] as { id: string; start_time: string; end_time: string }[],
}))

vi.mock('@/lib/google-calendar/client', () => ({
  createGoogleCalendarEvent: h.createGoogleCalendarEvent,
  deleteGoogleCalendarEvent: h.deleteGoogleCalendarEvent,
  updateGoogleCalendarEvent: h.updateGoogleCalendarEvent,
  getGoogleBusyIntervals: h.getGoogleBusyIntervals,
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: (fn: string, params: Record<string, unknown>) => {
      if (fn === 'create_booking_atomic') {
        const record: Record<string, unknown> = {
          id: 'booking-123',
          account_id: params.p_account_id,
          contact_id: params.p_contact_id,
          conversation_id: params.p_conversation_id ?? null,
          assigned_user_id: params.p_assigned_user_id ?? null,
          title: params.p_title,
          customer_name: params.p_customer_name,
          customer_phone: params.p_customer_phone ?? null,
          customer_email: params.p_customer_email ?? null,
          start_time: params.p_start_time,
          end_time: params.p_end_time,
          timezone: params.p_timezone,
          status: 'confirmed',
          booked_by: params.p_booked_by ?? 'staff',
          google_event_id: null,
          meet_link: null,
          location_or_link: params.p_location_or_link ?? null,
          notes: params.p_notes ?? null,
          reminder_sent_at: null,
          created_at: '2026-12-06T00:00:00Z',
          updated_at: '2026-12-06T00:00:00Z',
        }
        h.insertedBookings.push(record)
        return Promise.resolve({ data: record, error: null })
      }
      return Promise.resolve({ data: null, error: { message: 'unknown rpc' } })
    },
    from: (table: string) => {
      if (table === 'contacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      id: 'contact-1',
                      name: 'Alice',
                      phone: '+60123456789',
                      email: null,
                    },
                    error: null,
                  }),
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => {
            h.contactUpdates.push(patch)
            return {
              eq: () => ({
                eq: () => Promise.resolve({ error: null }),
              }),
            }
          },
        }
      }
      if (table === 'conversations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: { id: 'conv-1' }, error: null }),
              }),
            }),
          }),
        }
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: { user_id: 'user-1' }, error: null }),
              }),
            }),
          }),
        }
      }
      if (table === 'booking_settings') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
        }
      }
      if (table === 'bookings') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                lt: () => ({
                  gt: () =>
                    Promise.resolve({ data: h.localBookings, error: null }),
                }),
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => {
            if (h.insertedBookings[0]) {
              Object.assign(h.insertedBookings[0], patch)
            }
            return {
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: () =>
                      Promise.resolve({
                        data: h.insertedBookings[0] ?? null,
                        error: null,
                      }),
                  }),
                }),
              }),
            }
          },
        }
      }
      if (table === 'messages') {
        return {
          insert: (payload: Record<string, unknown>) => {
            h.insertedMessages.push(payload)
            return Promise.resolve({ error: null })
          },
        }
      }
      return {}
    },
  }),
}))

import { BookingError, createBooking } from './service'

describe('createBooking with Google Calendar sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.insertedBookings = []
    h.insertedMessages = []
    h.contactUpdates = []
    h.localBookings = []
    h.getGoogleBusyIntervals.mockResolvedValue([])
  })

  it('creates a Google Calendar event, attaches Meet URL + google_event_id, updates contact email, and logs system message', async () => {
    h.createGoogleCalendarEvent.mockResolvedValue({
      googleEventId: 'gcal-evt-999',
      meetLink: 'https://meet.google.com/abc-defg-hij',
    })

    const booking = await createBooking({
      accountId: 'acct-1',
      contactId: 'contact-1',
      conversationId: 'conv-1',
      title: 'Product Demo',
      customerName: 'Alice',
      customerEmail: 'alice@example.com',
      startTime: '2026-12-07T02:00:00.000Z',
      bookedBy: 'ai',
    })

    expect(booking.google_event_id).toBe('gcal-evt-999')
    expect(booking.meet_link).toBe('https://meet.google.com/abc-defg-hij')
    expect(h.insertedBookings).toHaveLength(1)
    expect(h.insertedBookings[0].google_event_id).toBe('gcal-evt-999')
    expect(h.insertedBookings[0].meet_link).toBe(
      'https://meet.google.com/abc-defg-hij',
    )
    expect(h.contactUpdates).toEqual([{ email: 'alice@example.com' }])
    expect(h.insertedMessages).toHaveLength(1)
    expect(h.insertedMessages[0].sender_type).toBe('system')
  })

  it('rejects double-booking with 409 when Google Calendar reports the slot as busy', async () => {
    h.getGoogleBusyIntervals.mockResolvedValue([
      {
        start: '2026-12-07T02:00:00.000Z',
        end: '2026-12-07T02:30:00.000Z',
      },
    ])

    await expect(
      createBooking({
        accountId: 'acct-1',
        contactId: 'contact-1',
        title: 'Product Demo',
        customerName: 'Alice',
        startTime: '2026-12-07T02:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      name: 'BookingError',
      status: 409,
      code: 'slot_unavailable',
    } satisfies Partial<BookingError>)

    expect(h.createGoogleCalendarEvent).not.toHaveBeenCalled()
    expect(h.insertedBookings).toHaveLength(0)
  })
})
