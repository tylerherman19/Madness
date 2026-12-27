import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/testMode'
import { verifyPassword, unknownAccountHash } from '@/lib/password'
import { createAdminSession, createSession } from '@/lib/session'
import { DEMO_ADMIN_EMAIL, demoMode } from '@/lib/demo/mode'
import { checkRateLimit, getIP } from '@/lib/rateLimit'
import { escapeIlike } from '@/lib/api'
import { serverError } from '@/lib/alerts'
import { SessionSecretError } from '@/lib/sessionSecret'

// Accept previously issued passwords with up to 72 string code units.
const MAX_LOGIN_PASSWORD_LENGTH = 72

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid login request' }, { status: 400 })
    const { email, password } = body

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    if (typeof email !== 'string' || !email.trim() || email.length > 254) {
      return NextResponse.json({ error: 'Invalid email' }, { status: 400 })
    }
    if (typeof password !== 'string' || password.length > MAX_LOGIN_PASSWORD_LENGTH) {
      return NextResponse.json({ error: 'Invalid password' }, { status: 400 })
    }

    const identity = email.trim().toLowerCase()
    const ip = await getIP()
    const accountKey = createHash('sha256').update(identity).digest('hex')
    const tooMany = () => NextResponse.json(
      { error: 'Too many login attempts. Try again in 15 minutes.' },
      { status: 429, headers: { 'Retry-After': '900' } }
    )
    const limits = await Promise.all([
      checkRateLimit(`login-account-network:${accountKey}:${ip}`, 10, 15 * 60),
      checkRateLimit(`login-network:${ip}`, 1000, 15 * 60),
    ])
    if (limits.some(limit => !limit.allowed)) return tooMany()
    // SEC-06: one account across every network, counted only for attempts the
    // per-network limits already let through (they increment on every call, so
    // running this one in parallel would let refused requests lock the account).
    // One address gets at most 40 an hour, so it alone can never reach 100;
    // rotating addresses no longer buys unlimited guesses.
    if (!(await checkRateLimit(`login-account:${accountKey}`, 100, 60 * 60)).allowed) return tooMany()
    const supabase = await getDb()
    const { data: players, error } = await supabase.from('players')
      .select('id, full_name, pin_hash, status')
      .ilike('email', escapeIlike(identity)).limit(2)
    if (error) throw error
    const player = players?.length === 1 ? players[0] : null
    // SEC-06: always do one bcrypt comparison so response time does not say
    // whether an email is registered.
    const valid = await verifyPassword(password, player?.pin_hash ?? await unknownAccountHash())
    if (!player || !valid) {
      return NextResponse.json({ error: 'Invalid email or password. Check both and try again.' }, { status: 401 })
    }

    await createSession({
      player_id: player.id,
      full_name: player.full_name,
      is_admin: false,
      expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    })

    // One login shows both sides of the demo: this entry is also its organizer.
    if (demoMode() && identity === DEMO_ADMIN_EMAIL) await createAdminSession()

    return NextResponse.json({ ok: true, full_name: player.full_name })
  } catch (err) {
    if (err instanceof SessionSecretError) return serverError('api/auth/login', err, 'Sign-in is temporarily unavailable. Please tell the pool organizer.', 503)
    return serverError('api/auth/login', err)
  }
}
