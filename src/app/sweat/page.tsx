import { redirect } from 'next/navigation'
import { isMarchCountdown } from '@/lib/march2027'
import { pageMetadata } from '@/lib/site'
import SweatBoard, { type MySweatPick } from './SweatBoard'
import FreshCopy from '@/app/components/FreshCopy'
import PoolShell from '@/app/components/PoolShell'
import { getContestCore } from '@/lib/dashboard'
import { getPoolConfig } from '@/lib/pool'
import { getDb, isTestMode } from '@/lib/testMode'
import { loadViewer } from '@/lib/myEntry'
import type { Game } from '@/types'
import { brandsFor } from '@/lib/teamBrand'
import { dayTitle, longDate, weekdayLong } from '@/lib/poolTheme'

// The board polls /api/sweat on its own; the shell is per request because it
// shows the signed-in player's own pick.
export const dynamic = 'force-dynamic'

export const metadata = pageMetadata('Sweat Board', 'Follow every pick in the Pick and Pray survivor pool as the games are played.', '/sweat', false)

export default async function SweatPage() {
  const [data, { session, picks }, sandbox] = await Promise.all([getContestCore(), loadViewer(), isTestMode()])
  const pool = data?.pool ?? (await getPoolConfig())
  if (isMarchCountdown(pool)) redirect('/')
  const mode = pool.competition_mode
  const period = data?.currentPeriod ?? null
  const dayNumber = period ? (data?.periods ?? []).findIndex((p) => p.id === period.id) + 1 : 0

  // The signed-in player's own picks are theirs to see before lock. An Elite
  // Eight pair can include the weekend's other day, whose games aren't on
  // today's board, so those picks carry their day and result with them.
  let myPicks: MySweatPick[] | null = null
  if (session) {
    const mine = picks.filter((pick) => data?.pickDays.includes(pick.slateId))
    const elsewhere = mine.filter((pick) => pick.slateId !== data?.slate?.id)
    const { data: otherGames } = elsewhere.length
      ? await (await getDb()).from('games').select('slate_id, home_team, away_team, result').in('slate_id', [...new Set(elsewhere.map((pick) => pick.slateId))])
      : { data: [] }
    myPicks = [
      ...mine.filter((pick) => !elsewhere.includes(pick)).map((pick) => ({ team: pick.team })),
      ...elsewhere.map((pick) => {
        const day = data?.slates.find((slate) => slate.id === pick.slateId)
        const game = ((otherGames ?? []) as Pick<Game, 'slate_id' | 'home_team' | 'away_team' | 'result'>[])
          .find((g) => g.slate_id === pick.slateId && (g.home_team === pick.team || g.away_team === pick.team))
        const result = !game || game.result === 'pending' ? 'pending' as const
          : game.result === 'void' || game.result === (game.home_team === pick.team ? 'home_win' : 'away_win') ? 'won' as const : 'lost' as const
        return { team: pick.team, otherDay: { day: day ? weekdayLong(String(day.slate_date)) : 'the other day', result } }
      }),
    ]
  }

  // Only today's teams: the board's own feed carries the brands for every
  // game it shows, so nothing is lost if the slate changes while it is open.
  const games = data?.slateGames ?? []
  const brands = brandsFor([...games.flatMap((g) => [g.home_team, g.away_team]), ...(myPicks ?? []).map((pick) => pick.team)], data?.teamBrands ?? {})

  return (
    <PoolShell mode={mode} seasonYear={pool.season_year} account={session?.full_name ?? null}>
      {session && <FreshCopy builtAt={new Date().toISOString()} />}
      <SweatBoard
        teamBrands={brands}
        myPicks={myPicks}
        sandbox={sandbox}
        kicker={period ? `${dayTitle(period.round, dayNumber)}, ${longDate(period.date)}` : ''}
      />
    </PoolShell>
  )
}
