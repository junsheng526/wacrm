import { describe, it, expect, vi, afterEach } from 'vitest'
import { generateOpenAi } from './providers/openai'
import { generateAnthropic } from './providers/anthropic'
import {
  BOOKING_AI_TOOLS,
  buildBookingSystemPromptSection,
} from '@/lib/bookings/ai-tools'
import { defaultBookingSettings } from '@/lib/bookings/defaults'

describe('AI Booking Tool Calling (OpenAI & Anthropic)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('executes OpenAI tool calls and returns the final reply with summed usage', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_1',
                      type: 'function',
                      function: {
                        name: 'get_available_booking_slots',
                        arguments: JSON.stringify({ date: '2026-12-07' }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'We have 09:00 and 11:00 available on Monday!',
                },
              },
            ],
            usage: { prompt_tokens: 150, completion_tokens: 15, total_tokens: 165 },
          }),
          { status: 200 },
        ),
      )

    const executeTool = vi.fn().mockResolvedValue({
      ok: true,
      available_slots: [{ time: '09:00' }, { time: '11:00' }],
    })

    const res = await generateOpenAi({
      apiKey: 'sk-test',
      model: 'gpt-5.4-mini',
      systemPrompt: 'You are a helpful assistant.',
      messages: [{ role: 'user', content: 'Are you free Monday?' }],
      timeoutMs: 10_000,
      tools: BOOKING_AI_TOOLS,
      executeTool,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(executeTool).toHaveBeenCalledWith('get_available_booking_slots', {
      date: '2026-12-07',
    })
    expect(res.text).toBe('We have 09:00 and 11:00 available on Monday!')
    expect(res.usage).toEqual({
      promptTokens: 250,
      completionTokens: 35,
      totalTokens: 285,
    })
  })

  it('executes Anthropic tool_use blocks and returns the confirmed Meet link reply', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'tool_use',
                id: 'toolu_1',
                name: 'create_customer_booking',
                input: {
                  customer_name: 'Alice',
                  date: '2026-12-07',
                  start_time: '09:00',
                  customer_email: 'alice@example.com',
                },
              },
            ],
            usage: { input_tokens: 120, output_tokens: 40 },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: 'Booked! Here is your Google Meet link: https://meet.google.com/xyz',
              },
            ],
            usage: { input_tokens: 180, output_tokens: 25 },
          }),
          { status: 200 },
        ),
      )

    const executeTool = vi.fn().mockResolvedValue({
      ok: true,
      booking_id: 'b-1',
      meet_link: 'https://meet.google.com/xyz',
    })

    const res = await generateAnthropic({
      apiKey: 'sk-ant-test',
      model: 'claude-haiku-4-5-20251001',
      systemPrompt: 'You are a helpful assistant.',
      messages: [{ role: 'user', content: 'Book Monday 9am, alice@example.com' }],
      timeoutMs: 10_000,
      tools: BOOKING_AI_TOOLS,
      executeTool,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(executeTool).toHaveBeenCalledWith('create_customer_booking', {
      customer_name: 'Alice',
      date: '2026-12-07',
      start_time: '09:00',
      customer_email: 'alice@example.com',
    })
    expect(res.text).toContain('https://meet.google.com/xyz')
    expect(res.usage).toEqual({
      promptTokens: 300,
      completionTokens: 65,
      totalTokens: 365,
    })
  })

  it('builds a booking system prompt with date, weekday, timezone, and email invite guidance', () => {
    const settings = defaultBookingSettings('acct-1')
    settings.timezone = 'Asia/Kuala_Lumpur'

    const section = buildBookingSystemPromptSection({
      settings,
      googleConnection: {
        account_id: 'acct-1',
        google_email: 'owner@example.com',
        calendar_id: 'primary',
        auto_create_meet: true,
        send_guest_invites: true,
        status: 'active',
        created_at: '2026-12-06T00:00:00Z',
        updated_at: '2026-12-06T00:00:00Z',
      },
      now: new Date('2026-12-06T06:00:00.000Z'), // 2026-12-06 14:00 Sunday MYT
    })

    expect(section).toContain('Asia/Kuala_Lumpur')
    expect(section).toContain('Sunday, 2026-12-06 14:00')
    expect(section).toContain('email address')
    expect(section).toContain('meet_link')
  })
})
