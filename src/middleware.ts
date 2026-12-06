import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

import {
  isCurrentAccountInvitePending,
  joinPathForUser,
} from '@/lib/auth/invite-pending'
import { extractSupabaseBearerToken } from '@/lib/supabase/bearer'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })
  const bearerToken = extractSupabaseBearerToken(
    request.headers.get('authorization'),
  )

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      ...(bearerToken
        ? {
            global: {
              headers: {
                Authorization: `Bearer ${bearerToken}`,
              },
            },
          }
        : {}),
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = bearerToken
    ? await supabase.auth.getUser(bearerToken)
    : await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  const pathname = request.nextUrl.pathname

  // Paths invite-pending users may use while finishing join / convert.
  const invitePendingAllowed =
    pathname.startsWith('/join') ||
    pathname.startsWith('/pending-invite') ||
    pathname.startsWith('/auth') ||
    pathname.startsWith('/api/invitations') ||
    pathname === '/api/account/convert-invite-pending' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password'

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  // Also: invite-pending owners without ?invite= go to their
  // stored join path (or /pending-invite), never /dashboard.
  if (user && (
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (pathname === '/login' || pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      const pending = await isCurrentAccountInvitePending(supabase)
      const joinPath = joinPathForUser(user)
      if (pending && joinPath) {
        url.pathname = joinPath
        url.search = ''
      } else if (pending) {
        url.pathname = '/pending-invite'
        url.search = ''
      } else {
        url.pathname = '/dashboard'
        url.search = ''
      }
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  const protectedPaths = ['/dashboard', '/inbox', '/contacts', '/pipelines', '/bookings', '/broadcasts', '/automations', '/flows', '/agents', '/notifications', '/settings']
  if (!user && protectedPaths.some(path => pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Invite-pending owners must not use the CRM as a silent trial.
  // Send them back to redeem (or the explicit convert page).
  if (user && !invitePendingAllowed) {
    const onProtected =
      protectedPaths.some((path) => pathname.startsWith(path)) ||
      (pathname.startsWith('/api/') &&
        pathname !== '/api/account/convert-invite-pending' &&
        !pathname.startsWith('/api/invitations'))

    if (onProtected) {
      const pending = await isCurrentAccountInvitePending(supabase)
      if (pending) {
        const joinPath = joinPathForUser(user)
        if (pathname.startsWith('/api/')) {
          return withRefreshedCookies(
            NextResponse.json(
              {
                error:
                  'Finish joining your team or start your own workspace before using the app',
                code: 'INVITE_PENDING',
              },
              { status: 403 },
            ),
          )
        }
        const url = request.nextUrl.clone()
        url.pathname = joinPath ?? '/pending-invite'
        url.search = ''
        return withRefreshedCookies(NextResponse.redirect(url))
      }
    }
  }

  // API routes that need auth (not webhooks)
  if (!user && pathname.startsWith('/api/whatsapp/') &&
      !pathname.includes('/webhook')) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
