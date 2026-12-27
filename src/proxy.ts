import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import { checkRateLimit } from '@/lib/rateLimit'
import { sessionSecretKey } from '@/lib/sessionSecret'
import { DEMO_NOT_SAVED, DEMO_WRITES, demoMode } from '@/lib/demo/mode'

const ADMIN_COOKIE = 'survivor_admin'

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (pathname.startsWith('/api/') && !pathname.startsWith('/api/webhooks/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.get('origin')
    if (origin && origin !== `${req.nextUrl.protocol}//${req.headers.get('host') ?? req.nextUrl.host}`) {
      return NextResponse.json({ error: 'Request origin is not allowed' }, { status: 403 })
    }
    if (demoMode() && !DEMO_WRITES.has(pathname)) return NextResponse.json({ error: DEMO_NOT_SAVED }, { status: 403 })
    const ip = req.headers.get('x-real-ip')?.trim() || req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown'
    const { allowed } = await checkRateLimit(`write:${ip}`, 1200, 60)
    if (!allowed) return NextResponse.json({ error: 'Too many requests. Please wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': '60' } })
  }
  if (!pathname.startsWith('/admin')) return NextResponse.next()

  if (pathname === '/admin/login') {
    // The demo has one login for both sides, by email.
    return demoMode() ? NextResponse.redirect(new URL('/login?next=/admin', req.url)) : NextResponse.next()
  }

  const token = req.cookies.get(ADMIN_COOKIE)?.value
  if (!token) {
    return NextResponse.redirect(new URL('/admin/login', req.url))
  }

  try {
    // A missing secret (or a weak one in enforce mode) throws and fails closed to the login page.
    const { payload } = await jwtVerify(token, sessionSecretKey(), { algorithms: ['HS256'], issuer: 'madness', audience: `madness:${process.env.VERCEL_ENV ?? 'local'}` })
    // A valid signature alone is insufficient: player session tokens are signed
    // with the same secret. Require the is_admin claim set only for admin sessions.
    if (payload.is_admin !== true || payload.purpose !== 'admin') {
      return NextResponse.redirect(new URL('/admin/login', req.url))
    }
    return NextResponse.next()
  } catch {
    return NextResponse.redirect(new URL('/admin/login', req.url))
  }
}

export const config = {
  matcher: [
    '/admin/:path*',
    // These GET-only routes are public reads or authenticate in the handler.
    // Keep writes and admin routes behind the request-origin and rate checks.
    '/api/((?!(?:contest-update|live-scores|sweat|health|operations/health|cron/worker)$).*)',
  ],
}
