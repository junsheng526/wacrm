import crypto from 'node:crypto'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { getAccountGoogleOAuthCredentials } from './config'
import { refreshGoogleAccessToken } from './oauth'
import type {
  GoogleCalendarConnectionStatus,
  GoogleCalendarConnectionSummary,
  GoogleCalendarListItem,
} from '@/types'

// ============================================================
// Google Calendar REST v3 client + automatic OAuth token refresh.
// ============================================================

const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3'
const REFRESH_BUFFER_MS = 5 * 60 * 1000 // Refresh when within 5 minutes of expiry

const inFlightRefreshes = new Map<string, Promise<ValidGoogleClient | null>>()

interface ConnectionRow {
  account_id: string
  google_email: string
  calendar_id: string
  access_token_encrypted: string
  refresh_token_encrypted: string
  token_expires_at: string
  auto_create_meet: boolean
  send_guest_invites: boolean
  status: GoogleCalendarConnectionStatus
  created_at: string
  updated_at: string
}

export interface ValidGoogleClient {
  accountId: string
  accessToken: string
  googleEmail: string
  calendarId: string
  autoCreateMeet: boolean
  sendGuestInvites: boolean
}

export interface BusyInterval {
  start: string
  end: string
}

export interface GoogleCalendarEventInput {
  title: string
  description?: string | null
  startTime: string
  endTime: string
  timezone: string
  customerName: string
  customerEmail?: string | null
  location?: string | null
}

export interface GoogleCalendarEventResult {
  googleEventId: string
  meetLink: string | null
  notFound?: false
}

export type UpdateGoogleCalendarEventResult =
  | GoogleCalendarEventResult
  | { notFound: true }
  | null

/**
 * Load non-sensitive connection summary for UI / AI prompt context.
 */
export async function getGoogleCalendarConnectionSummary(
  accountId: string,
): Promise<GoogleCalendarConnectionSummary | null> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('google_calendar_connections')
    .select(
      'account_id, google_email, calendar_id, auto_create_meet, send_guest_invites, status, created_at, updated_at',
    )
    .eq('account_id', accountId)
    .maybeSingle()

  if (error || !data) return null
  return data as GoogleCalendarConnectionSummary
}

async function refreshAccountClient(
  accountId: string,
  row: ConnectionRow,
  refreshToken: string,
): Promise<ValidGoogleClient | null> {
  try {
    const db = supabaseAdmin()
    const creds = await getAccountGoogleOAuthCredentials(accountId)
    if (creds.status !== 'ok') {
      console.error(
        `[google-calendar] cannot refresh token for account ${accountId}: OAuth credentials ${creds.status}`,
      )
      if (creds.status === 'corrupted') {
        await db
          .from('google_calendar_connections')
          .update({ status: 'error' })
          .eq('account_id', accountId)
          .eq('refresh_token_encrypted', row.refresh_token_encrypted)
      }
      return null
    }

    const refreshed = await refreshGoogleAccessToken(
      refreshToken,
      creds.credentials,
    )
    if (!refreshed.ok) {
      console.error(
        `[google-calendar] token refresh failed for account ${accountId}: ${refreshed.error}`,
      )
      if (refreshed.invalidGrant) {
        await db
          .from('google_calendar_connections')
          .update({ status: 'error' })
          .eq('account_id', accountId)
          .eq('refresh_token_encrypted', row.refresh_token_encrypted)
      }
      return null
    }

    const accessToken = refreshed.accessToken
    const newExpiresAt = new Date(
      Date.now() + refreshed.expiresInSeconds * 1000,
    ).toISOString()

    await db
      .from('google_calendar_connections')
      .update({
        access_token_encrypted: encrypt(accessToken),
        token_expires_at: newExpiresAt,
        status: 'active',
      })
      .eq('account_id', accountId)
      .eq('refresh_token_encrypted', row.refresh_token_encrypted)

    return {
      accountId,
      accessToken,
      googleEmail: row.google_email,
      calendarId: row.calendar_id || 'primary',
      autoCreateMeet: row.auto_create_meet,
      sendGuestInvites: row.send_guest_invites,
    }
  } catch (err) {
    console.warn('[google-calendar] token refresh error:', err)
    return null
  }
}

/**
 * Resolve a valid, refreshed Google OAuth access token for an account.
 *
 * Automatically refreshes via `refresh_token` when `token_expires_at` is
 * within 5 minutes and persists the new encrypted access token. Deduplicates
 * concurrent refreshes per account in memory and guards DB updates against
 * stale `refresh_token_encrypted` values.
 */
export async function getValidGoogleClient(
  accountId: string,
): Promise<ValidGoogleClient | null> {
  try {
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('google_calendar_connections')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()

    if (error || !data) return null
    const row = data as ConnectionRow
    if (row.status !== 'active') return null

    let accessToken: string
    let refreshToken: string
    try {
      accessToken = decrypt(row.access_token_encrypted)
      refreshToken = decrypt(row.refresh_token_encrypted)
    } catch (err) {
      console.error('[google-calendar] failed to decrypt tokens:', err)
      await db
        .from('google_calendar_connections')
        .update({ status: 'error' })
        .eq('account_id', accountId)
        .eq('refresh_token_encrypted', row.refresh_token_encrypted)
      return null
    }

    const expiresAtMs = new Date(row.token_expires_at).getTime()
    const needsRefresh =
      !Number.isFinite(expiresAtMs) ||
      expiresAtMs - Date.now() <= REFRESH_BUFFER_MS

    if (needsRefresh) {
      const existingRefresh = inFlightRefreshes.get(accountId)
      if (existingRefresh) {
        return await existingRefresh
      }

      const refreshPromise = refreshAccountClient(accountId, row, refreshToken)
        .finally(() => {
          inFlightRefreshes.delete(accountId)
        })
      inFlightRefreshes.set(accountId, refreshPromise)
      return await refreshPromise
    }

    return {
      accountId,
      accessToken,
      googleEmail: row.google_email,
      calendarId: row.calendar_id || 'primary',
      autoCreateMeet: row.auto_create_meet,
      sendGuestInvites: row.send_guest_invites,
    }
  } catch (err) {
    console.warn('[google-calendar] getValidGoogleClient failed:', err)
    return null
  }
}

interface FreeBusyResponse {
  calendars?: Record<
    string,
    {
      busy?: Array<{ start?: string; end?: string }>
      errors?: Array<{ domain?: string; reason?: string }>
    }
  >
}

/**
 * Query Google Calendar FreeBusy API for busy intervals on the connected
 * calendar. Returns an empty array if not connected or if the API fails
 * transiently (so local bookings continue to work).
 */
export async function getGoogleBusyIntervals(
  accountId: string,
  timeMin: string,
  timeMax: string,
): Promise<BusyInterval[]> {
  try {
    const client = await getValidGoogleClient(accountId)
    if (!client) return []

    const res = await fetch(`${GOOGLE_CALENDAR_API_BASE}/freeBusy`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${client.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        timeMin,
        timeMax,
        items: [{ id: client.calendarId }],
      }),
      signal: AbortSignal.timeout(10_000),
    })

    if (!res.ok) {
      console.warn(
        `[google-calendar] freeBusy returned HTTP ${res.status} for account ${accountId}`,
      )
      return []
    }

    const data = (await res.json().catch(() => null)) as FreeBusyResponse | null
    const calEntry = data?.calendars?.[client.calendarId]
    if (!calEntry?.busy) return []

    return calEntry.busy.filter(
      (interval): interval is BusyInterval =>
        typeof interval.start === 'string' && typeof interval.end === 'string',
    )
  } catch (err) {
    console.warn('[google-calendar] freeBusy request failed:', err)
    return []
  }
}

interface CalendarListApiResponse {
  items?: Array<{
    id?: string
    summary?: string
    primary?: boolean
    accessRole?: string
  }>
}

/**
 * List writable calendars for the connected Google account.
 * Falls back gracefully to the primary/configured calendar when minimal
 * OAuth scopes do not grant calendarList read access.
 */
export async function listGoogleCalendars(
  accountId: string,
): Promise<GoogleCalendarListItem[]> {
  try {
    const client = await getValidGoogleClient(accountId)
    if (!client) return []

    const fallback: GoogleCalendarListItem[] = [
      {
        id: 'primary',
        summary: `Primary (${client.googleEmail})`,
        primary: true,
        accessRole: 'owner',
      },
    ]
    if (client.calendarId !== 'primary') {
      fallback.push({
        id: client.calendarId,
        summary: client.calendarId,
        primary: false,
        accessRole: 'writer',
      })
    }

    try {
      const res = await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/users/me/calendarList?minAccessRole=writer`,
        {
          headers: { Authorization: `Bearer ${client.accessToken}` },
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (!res.ok) return fallback

      const data = (await res
        .json()
        .catch(() => null)) as CalendarListApiResponse | null
      const items = (data?.items ?? [])
        .filter((item): item is Required<Pick<GoogleCalendarListItem, 'id'>> & typeof item =>
          typeof item.id === 'string' && item.id.length > 0,
        )
        .map((item) => ({
          id: item.id,
          summary: item.summary ?? item.id,
          primary: Boolean(item.primary),
          accessRole: item.accessRole ?? 'writer',
        }))

      return items.length > 0 ? items : fallback
    } catch {
      return fallback
    }
  } catch (err) {
    console.warn('[google-calendar] listGoogleCalendars failed:', err)
    return []
  }
}

interface GoogleEventApiResponse {
  id?: string
  hangoutLink?: string
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType?: string
      uri?: string
    }>
  }
}

function extractMeetLink(data: GoogleEventApiResponse | null): string | null {
  if (!data) return null
  if (typeof data.hangoutLink === 'string' && data.hangoutLink.trim()) {
    return data.hangoutLink.trim()
  }
  const videoEntry = data.conferenceData?.entryPoints?.find(
    (ep) => ep.entryPointType === 'video' && typeof ep.uri === 'string',
  )
  return videoEntry?.uri?.trim() || null
}

/**
 * Create a Google Calendar event with optional Google Meet link and guest
 * email invite. Returns null if Google Calendar is not connected.
 */
export async function createGoogleCalendarEvent(
  accountId: string,
  input: GoogleCalendarEventInput,
): Promise<GoogleCalendarEventResult | null> {
  try {
    const client = await getValidGoogleClient(accountId)
    if (!client) return null

    const hasGuestInvite = Boolean(
      input.customerEmail?.trim() && client.sendGuestInvites,
    )
    const sendUpdates = hasGuestInvite ? 'all' : 'none'

    const body: Record<string, unknown> = {
      summary: input.title,
      description: input.description ?? undefined,
      start: {
        dateTime: input.startTime,
        timeZone: input.timezone,
      },
      end: {
        dateTime: input.endTime,
        timeZone: input.timezone,
      },
    }

    if (input.location && !client.autoCreateMeet) {
      body.location = input.location
    }

    if (hasGuestInvite && input.customerEmail) {
      body.attendees = [
        {
          email: input.customerEmail.trim(),
          displayName: input.customerName,
        },
      ]
    }

    if (client.autoCreateMeet) {
      body.conferenceData = {
        createRequest: {
          requestId: crypto.randomUUID(),
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      }
    }

    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(
      client.calendarId,
    )}/events?conferenceDataVersion=1&sendUpdates=${sendUpdates}`

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${client.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      console.error(
        `[google-calendar] createEvent failed (HTTP ${res.status}):`,
        errText.slice(0, 300),
      )
      return null
    }

    const data = (await res
      .json()
      .catch(() => null)) as GoogleEventApiResponse | null
    if (!data?.id) return null

    return {
      googleEventId: data.id,
      meetLink: extractMeetLink(data),
    }
  } catch (err) {
    console.warn('[google-calendar] createEvent failed:', err)
    return null
  }
}

/**
 * Update an existing Google Calendar event (used on reschedule or edit).
 * Returns `{ notFound: true }` if Google reports 404/410 so callers can
 * clear stale `google_event_id` references.
 */
export async function updateGoogleCalendarEvent(
  accountId: string,
  googleEventId: string,
  input: GoogleCalendarEventInput,
): Promise<UpdateGoogleCalendarEventResult> {
  try {
    const client = await getValidGoogleClient(accountId)
    if (!client) return null

    const hasGuestInvite = Boolean(
      input.customerEmail?.trim() && client.sendGuestInvites,
    )
    const sendUpdates = hasGuestInvite ? 'all' : 'none'

    const body: Record<string, unknown> = {
      summary: input.title,
      description: input.description ?? undefined,
      start: {
        dateTime: input.startTime,
        timeZone: input.timezone,
      },
      end: {
        dateTime: input.endTime,
        timeZone: input.timezone,
      },
    }

    if (hasGuestInvite && input.customerEmail) {
      body.attendees = [
        {
          email: input.customerEmail.trim(),
          displayName: input.customerName,
        },
      ]
    }

    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(
      client.calendarId,
    )}/events/${encodeURIComponent(googleEventId)}?conferenceDataVersion=1&sendUpdates=${sendUpdates}`

    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${client.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })

    if (res.status === 404 || res.status === 410) {
      return { notFound: true }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      console.error(
        `[google-calendar] updateEvent failed (HTTP ${res.status}):`,
        errText.slice(0, 300),
      )
      return null
    }

    const data = (await res
      .json()
      .catch(() => null)) as GoogleEventApiResponse | null
    if (!data?.id) return null

    return {
      googleEventId: data.id,
      meetLink: extractMeetLink(data),
    }
  } catch (err) {
    console.warn('[google-calendar] updateEvent failed:', err)
    return null
  }
}

/**
 * Delete a Google Calendar event (used on booking cancellation).
 * Treats 204, 404, and 410 as successful cleanup.
 */
export async function deleteGoogleCalendarEvent(
  accountId: string,
  googleEventId: string,
): Promise<boolean> {
  try {
    const client = await getValidGoogleClient(accountId)
    if (!client) return false

    const sendUpdates = client.sendGuestInvites ? 'all' : 'none'
    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(
      client.calendarId,
    )}/events/${encodeURIComponent(googleEventId)}?sendUpdates=${sendUpdates}`

    const res = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${client.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    })
    return res.ok || res.status === 404 || res.status === 410
  } catch (err) {
    console.warn('[google-calendar] deleteEvent failed:', err)
    return false
  }
}
