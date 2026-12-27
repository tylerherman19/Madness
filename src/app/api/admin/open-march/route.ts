import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api'
import { serverError } from '@/lib/alerts'
import { getDb, getEffectiveNow } from '@/lib/testMode'
import { getPoolConfig } from '@/lib/pool'
import { syncSlateFromEspn } from '@/lib/espnSync'
import { openMarch } from '@/lib/openMarch'
import { isMarchCountdown, MARCH_2027_FIRST_TIP, MARCH_2027_START } from '@/lib/march2027'
import type { Game } from '@/types'

// The organizer's manual version of what the schedule job does on March 17 and
// 18: load the March 18 games and open picks if they are all confirmed.
export async function POST() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized
  try {
    const db = await getDb()
    if (!isMarchCountdown(await getPoolConfig(db, true))) {
      return NextResponse.json({ error: 'The countdown is not running. Refresh the page.' }, { status: 409 })
    }
    const now = await getEffectiveNow()
    if (now.getTime() >= Date.parse(MARCH_2027_FIRST_TIP)) {
      return NextResponse.json({ error: 'March 18 has already tipped off, so its picks can no longer open.' }, { status: 409 })
    }
    const sync = await syncSlateFromEspn(db, MARCH_2027_START.replaceAll('-', ''), 2027)
    if (await openMarch(db, now, 'admin', sync)) return NextResponse.json({ ok: true })

    // Say what is missing.
    if (sync.reviewGames?.length) return NextResponse.json({ error: `${sync.reviewGames.length} March 18 games need review on the Schedule page first.` }, { status: 409 })
    if (!sync.ok && !sync.error?.startsWith('No games found')) return NextResponse.json({ error: sync.error ?? 'The schedule could not be loaded. Try again in a few minutes.' }, { status: 409 })
    const { data, error } = sync.slateId ? await db.from('games').select('*').eq('slate_id', sync.slateId) : { data: [], error: null }
    if (error) throw error
    const games = (data ?? []) as Game[]
    const confirmed = games.filter(game => !game.time_tbd && game.home_seed && game.away_seed && ![game.home_team, game.away_team].some(team => /^TBD/i.test(team))).length
    return NextResponse.json({ error: `Not ready yet: ${confirmed} of 16 March 18 games are confirmed. Nothing was changed.` }, { status: 409 })
  } catch (error) {
    return serverError('api/admin/open-march', error)
  }
}
