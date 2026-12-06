import crypto from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// Firebase Cloud Messaging (FCM HTTP v1) push sender.
//
// Uses Node's built-in `crypto` (RS256 service-account JWT) +
// `fetch` with zero extra npm dependencies. Gracefully no-ops
// when Firebase env vars are not configured.
// ============================================================

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000 // Refresh ~5m before expiry
const SEND_BATCH_SIZE = 20

interface FcmConfig {
  projectId: string
  clientEmail: string
  privateKey: string
}

interface CachedAccessToken {
  cacheKey: string
  accessToken: string
  expiresAtMs: number
}

interface DeviceTokenRow {
  id: string
  user_id: string
  token: string
}

interface FcmErrorDetail {
  errorCode?: string
}

interface FcmErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
    details?: FcmErrorDetail[]
  }
}

export interface InboundPushInput {
  accountId: string
  conversationId: string
  contactName: string
  messagePreview: string
  assignedAgentId?: string | null
}

let cachedToken: CachedAccessToken | null = null
let inFlightTokenFetch: Promise<string | null> | null = null

let _adminClient: SupabaseClient | null = null
function getAdminClient(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}

function getFcmConfig(): FcmConfig | null {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim()
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim()
  const rawKey = process.env.FIREBASE_PRIVATE_KEY?.trim()
  if (!projectId || !clientEmail || !rawKey) return null

  const privateKey = rawKey.replace(/^["']|["']$/g, '').replace(/\\n/g, '\n')
  return { projectId, clientEmail, privateKey }
}

export function isFcmConfigured(): boolean {
  return getFcmConfig() !== null
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

function createServiceAccountJwt(config: FcmConfig): string {
  const nowSec = Math.floor(Date.now() / 1000)
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: config.clientEmail,
      scope: FCM_SCOPE,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  )
  const signingInput = `${header}.${claims}`
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(config.privateKey, 'base64url')

  return `${signingInput}.${signature}`
}

async function fetchFcmAccessToken(config: FcmConfig): Promise<string | null> {
  const cacheKey = `${config.projectId}:${config.clientEmail}`
  if (
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    cachedToken.expiresAtMs - Date.now() > TOKEN_REFRESH_BUFFER_MS
  ) {
    return cachedToken.accessToken
  }

  if (inFlightTokenFetch) {
    return await inFlightTokenFetch
  }

  inFlightTokenFetch = (async () => {
    try {
      const assertion = createServiceAccountJwt(config)
      const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
        signal: AbortSignal.timeout(10_000),
      })

      const body = (await res.json().catch(() => null)) as {
        access_token?: string
        expires_in?: number
        error?: string
        error_description?: string
      } | null

      if (!res.ok || !body?.access_token) {
        console.warn(
          '[fcm] OAuth token exchange failed:',
          body?.error_description ?? body?.error ?? `HTTP ${res.status}`,
        )
        return null
      }

      const expiresInMs =
        typeof body.expires_in === 'number' && body.expires_in > 0
          ? body.expires_in * 1000
          : 3600 * 1000

      cachedToken = {
        cacheKey,
        accessToken: body.access_token,
        expiresAtMs: Date.now() + expiresInMs,
      }
      return body.access_token
    } catch (err) {
      console.warn('[fcm] OAuth token request failed:', err)
      return null
    } finally {
      inFlightTokenFetch = null
    }
  })()

  return await inFlightTokenFetch
}

function isUnregisteredFcmResponse(status: number, body: FcmErrorBody | null): boolean {
  const details = body?.error?.details
  if (
    Array.isArray(details) &&
    details.some((d) => d?.errorCode === 'UNREGISTERED')
  ) {
    return true
  }
  return status === 404 && body?.error?.status === 'NOT_FOUND'
}

function truncate(value: string, maxLen: number): string {
  const cleaned = value.trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, maxLen - 1)}…`
}

async function resolveTargetTokens(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  fallbackAssignedAgentId: string | null | undefined,
): Promise<DeviceTokenRow[]> {
  let assignedAgentId = fallbackAssignedAgentId ?? null

  // Re-read assigned_agent_id in case automations or AI handoff assigned the
  // conversation after the initial webhook snapshot was loaded.
  const { data: convRow } = await db
    .from('conversations')
    .select('assigned_agent_id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()

  if (convRow && 'assigned_agent_id' in convRow) {
    assignedAgentId =
      (convRow.assigned_agent_id as string | null | undefined) ?? null
  }

  if (assignedAgentId) {
    const { data: member } = await db
      .from('profiles')
      .select('user_id')
      .eq('account_id', accountId)
      .eq('user_id', assignedAgentId)
      .maybeSingle()

    if (!member) return []

    const { data: tokens, error } = await db
      .from('device_tokens')
      .select('id, user_id, token')
      .eq('account_id', accountId)
      .eq('user_id', assignedAgentId)

    if (error) {
      console.warn('[fcm] device_tokens lookup failed:', error.message)
      return []
    }
    return (tokens ?? []) as DeviceTokenRow[]
  }

  const { data: members, error: membersErr } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId)

  if (membersErr || !members || members.length === 0) return []

  const memberIds = members
    .map((m) => m.user_id as string | undefined)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)

  if (memberIds.length === 0) return []

  const { data: tokens, error } = await db
    .from('device_tokens')
    .select('id, user_id, token')
    .eq('account_id', accountId)
    .in('user_id', memberIds)

  if (error) {
    console.warn('[fcm] device_tokens lookup failed:', error.message)
    return []
  }
  return (tokens ?? []) as DeviceTokenRow[]
}

/**
 * Send FCM HTTP v1 push notifications for an inbound customer WhatsApp
 * message. Best-effort — never throws and no-ops cleanly when Firebase
 * credentials are unset.
 */
export async function sendInboundPushNotifications(
  input: InboundPushInput,
): Promise<void> {
  try {
    const config = getFcmConfig()
    if (!config) return

    const db = getAdminClient()
    const targetTokens = await resolveTargetTokens(
      db,
      input.accountId,
      input.conversationId,
      input.assignedAgentId,
    )
    if (targetTokens.length === 0) return

    const accessToken = await fetchFcmAccessToken(config)
    if (!accessToken) return

    const title = truncate(input.contactName || 'New WhatsApp message', 100)
    const body = truncate(input.messagePreview || 'New message received', 240)
    const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      config.projectId,
    )}/messages:send`

    const unregisteredIds: string[] = []

    for (let i = 0; i < targetTokens.length; i += SEND_BATCH_SIZE) {
      const batch = targetTokens.slice(i, i + SEND_BATCH_SIZE)
      await Promise.allSettled(
        batch.map(async (row) => {
          try {
            const res = await fetch(fcmUrl, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                message: {
                  token: row.token,
                  notification: { title, body },
                  data: {
                    conversation_id: input.conversationId,
                    conversationId: input.conversationId,
                    route: 'chat',
                    title,
                    body,
                  },
                  android: {
                    priority: 'HIGH',
                    notification: {
                      channel_id: 'wacrm_leads',
                    },
                  },
                },
              }),
              signal: AbortSignal.timeout(10_000),
            })

            if (!res.ok) {
              const errBody = (await res
                .json()
                .catch(() => null)) as FcmErrorBody | null
              if (isUnregisteredFcmResponse(res.status, errBody)) {
                unregisteredIds.push(row.id)
              } else {
                console.warn(
                  `[fcm] send failed (HTTP ${res.status}):`,
                  errBody?.error?.message ?? 'unknown error',
                )
              }
            }
          } catch (err) {
            console.warn('[fcm] send request failed:', err)
          }
        }),
      )
    }

    if (unregisteredIds.length > 0) {
      const { error: delErr } = await db
        .from('device_tokens')
        .delete()
        .eq('account_id', input.accountId)
        .in('id', unregisteredIds)

      if (delErr) {
        console.warn(
          '[fcm] failed to delete unregistered device tokens:',
          delErr.message,
        )
      }
    }
  } catch (err) {
    console.warn('[fcm] sendInboundPushNotifications failed:', err)
  }
}
