import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/testMode'
import { adminSessionId, getAdminSession, getSession } from '@/lib/session'
import { isUuid, readJsonObject } from '@/lib/api'
import { checkRateLimit } from '@/lib/rateLimit'
import { revalidateContest } from '@/lib/revalidateContest'
import { serverError } from '@/lib/alerts'

const STALE = 'Your saved Elite Eight picks changed since this page loaded. Check them, then save again.'

export async function POST(request: NextRequest) {
  const body = await readJsonObject(request)
  // An organizer enters or corrects a pair for a player, as on /api/picks.
  // An expired organizer session is refused, never treated as a player's save.
  const isAdmin = body?.submitted_by_admin === true
  if (isAdmin && !await getAdminSession()) return NextResponse.json({ error: 'Sign in as an organizer to enter picks for a player.' }, { status: 401 })
  const session = isAdmin ? null : await getSession()
  if (!isAdmin && !session) return NextResponse.json({ error: 'Sign in to submit your picks.' }, { status: 401 })
  const playerId = isAdmin ? body?.player_id_override : session?.player_id
  if (!isUuid(playerId)) return NextResponse.json({ error: 'Choose a player.' }, { status: 400 })
  const reason = isAdmin && typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (isAdmin && (reason.length < 3 || reason.length > 500)) return NextResponse.json({ error: 'Administrator corrections require a reason.' }, { status: 400 })
  if (!body || !isUuid(body.request_id) || !Array.isArray(body.picks) || body.picks.length !== 2 ||
      !body.picks.every(pick => pick && isUuid(pick.slate_id) && typeof pick.team === 'string' &&
        pick.team.length > 0 && pick.team.length <= 80 &&
        (pick.pick_id == null || (isUuid(pick.pick_id) && typeof pick.expected === 'string' && Number.isFinite(Date.parse(pick.expected)))))) {
    return NextResponse.json({ error: 'Choose two Elite Eight teams before submitting.' }, { status: 400 })
  }
  const pair = body.picks.map(pick => ({ slate_id: pick.slate_id, team: pick.team, pick_id: pick.pick_id ?? null, expected: pick.expected ?? null }))
  const { allowed } = await checkRateLimit(`pick:${playerId}`, 30, 60)
  if (!allowed) return NextResponse.json({ error: 'Too many pick changes. Try again in a minute.' }, { status: 429 })
  try {
    const db = await getDb()
    const { data, error } = isAdmin
      ? await db.rpc('admin_save_march_2027_elite_pair', {
          p_player: playerId, p_request: body.request_id, p_pair: pair, p_admin_actor: await adminSessionId(), p_reason: reason,
        })
      : await db.rpc('save_march_2027_elite_pair', { p_player: playerId, p_request: body.request_id, p_pair: pair })
    if (isAdmin && error?.code === 'PGRST202') {
      return NextResponse.json({ error: 'Database update 050 has not been applied yet, so organizers cannot enter Elite Eight pairs. Nothing was saved.' }, { status: 503 })
    }
    if (error?.code === 'P0001' && /stale pick version|picks changed/i.test(error.message)) {
      return NextResponse.json({ error: isAdmin ? 'This player’s picks changed since the page loaded. Refresh and try again.' : STALE }, { status: 409 })
    }
    if (error?.code === 'P0001') return NextResponse.json({ error: error.message }, { status: 409 })
    if (error) throw error
    revalidateContest({ picksOnly: !isAdmin })
    return NextResponse.json({ ok: true, ...data })
  } catch (error) {
    return serverError('api/picks/elite-eight', error, 'The save could not be confirmed. Retry the same two picks.')
  }
}
