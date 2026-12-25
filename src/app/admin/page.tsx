import { allRows } from '@/lib/db'
import { redirect } from 'next/navigation'
import { getAdminSession } from '@/lib/session'
import { getDb, getEffectiveNow } from '@/lib/testMode'
import { getSignupCutoff } from '@/lib/season'
import { getPoolConfig } from '@/lib/pool'
import { getTeamBrandDirectory } from '@/lib/sharedData'
import { formatCentralTime } from '@/lib/deadline'
import { seedTotalsByPlayer } from '@/lib/standings'
import { loadAll } from '@/lib/seasonData'
import Link from 'next/link'
import AdvanceWeekButton from './AdvanceWeekButton'
import SetActiveWeek from './SetActiveWeek'
import StaleDayBanner from './StaleDayBanner'
import { staleDay } from '@/lib/staleDay'
import { currentPickDays } from '@/lib/march2027'

export const metadata = { title: 'Dashboard', description: 'Pick and Pray administration: dashboard.' }

export default async function AdminDashboard() {
  const isAdmin = await getAdminSession()
  if (!isAdmin) redirect('/admin/login')
  const supabase = await getDb()

  const [
    { data: slate },
    { data: players },
    { data: allWeeks },
    { data: allPicks },
    signupAnchor,
    now,
    pool,
  ] = await Promise.all([
    supabase.from('slates').select('*').eq('is_active', true).single(),
    allRows(supabase.from('players').select('id, full_name, email, status, paid')),
    supabase.from('slates').select('id, slate_number, slate_date, season_year, is_active').order('slate_date'),
    loadAll<{ player_id: string; seed: number | null }>(supabase, 'picks', 'player_id, seed').then((data) => ({ data })),
    getSignupCutoff(),
    getEffectiveNow(),
    getPoolConfig(supabase),
  ])

  const {data:completion,error:completionError}=await supabase.rpc('contest_counts')

  // Surfaced so the signup gate is inspectable rather than inferred — this is
  // the exact value haveSignupsClosed() compares against.
  const signupsClosed = signupAnchor ? now >= signupAnchor.cutoff : false

  const alive = players?.filter((p: { status: string }) => p.status === 'alive') || []

  // Internal test accounts shouldn't clutter chase lists
  const realPlayers = (players || []).filter(
    (p: { email: string }) => !p.email?.endsWith('@nflsurvivor.internal')
  )
  const unpaidPlayers = realPlayers.filter((p: { paid: boolean }) => !p.paid)

  // Seed totals are a running tournament score, not a snapshot of the active
  // slate. Include every real player so the admin can also see who is still at
  // zero before their first seeded pick.
  const seedTotals = seedTotalsByPlayer(allPicks || [])
  const seededPickCounts: Record<string, number> = {}
  for (const pick of allPicks || []) {
    if (pick.seed != null) {
      seededPickCounts[pick.player_id] = (seededPickCounts[pick.player_id] || 0) + 1
    }
  }
  const seedLeaderboard = realPlayers
    .map((player: { id: string; full_name: string; status: string }) => ({
      ...player,
      seedTotal: seedTotals[player.id] || 0,
      seededPicks: seededPickCounts[player.id] || 0,
    }))
    .sort(
      (a: { seedTotal: number; full_name: string }, b: { seedTotal: number; full_name: string }) =>
        b.seedTotal - a.seedTotal ||
        a.full_name.localeCompare(b.full_name, undefined, { sensitivity: 'base' })
    )

  let pickCount = 0
  let pickDistribution: { team: string; count: number; pct: number }[] = []
  let notPickedYet: string[] = []
  let games: { id: string; home_team: string; away_team: string; result: string }[] = []

  if (slate) {
    // Elite Eight picks come in pairs that may both be on the other day.
    const pickDays = currentPickDays(pool, slate, allWeeks ?? [])
    const [{ data: picks }, { data: gamesData }] = await Promise.all([
      allRows(supabase.from('picks').select('player_id, team').in('slate_id', pickDays)),
      supabase.from('games').select('id, home_team, away_team, result').eq('slate_id', slate.id).order('tip_time'),
    ])
    games = gamesData || []
    const picksData = picks || []
    const pickedIds = new Set(picksData.map((p: { player_id: string }) => p.player_id))
    pickCount = pickedIds.size

    const countByTeam: Record<string, number> = {}
    for (const p of picksData) {
      countByTeam[p.team] = (countByTeam[p.team] || 0) + 1
    }
    pickDistribution = Object.entries(countByTeam)
      .map(([team, count]) => ({ team, count, pct: pickCount > 0 ? (count / pickCount) * 100 : 0 }))
      .sort((a, b) => b.count - a.count)

    notPickedYet = realPlayers
      .filter((p: { id: string; status: string }) => p.status === 'alive' && !pickedIds.has(p.id))
      .map((p: { full_name: string }) => p.full_name)
      .sort()
  }

  const brands = await getTeamBrandDirectory()
  const stale = staleDay(slate?.slate_date, now)
  const gradedCount = games.filter((g) => g.result !== 'pending').length

  const unpaidNames = unpaidPlayers.map((p: { full_name: string }) => p.full_name).sort()
  const tournament = pool.competition_mode === 'march-madness'
  const day = slate ? new Date(`${String(slate.slate_date).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : null

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 space-y-10">
      <div>
        <h1>Overview</h1>
        {day && <p className="mt-1 text-muted">{day}{completion?.requirement?.deadline ? `, picks lock ${formatCentralTime(new Date(completion.requirement.deadline)).replace(/^.*?, .*?, /, 'at ')}` : ''}</p>}
      </div>
      {completionError && <p role="alert" className="text-danger">Pick counts are unavailable. Refresh to try again.</p>}
      {stale.stale && stale.activeDate && <StaleDayBanner activeDate={stale.activeDate} expectedDate={stale.expectedDate} daysBehind={stale.daysBehind} />}
      {!slate && (
        <p className="text-warning">No day is active. <Link href="/admin/schedule" className="underline">Load the schedule</Link></p>
      )}

      {slate && (
        <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
          <section>
            <h2 className="text-xl font-semibold">{notPickedYet.length ? `${notPickedYet.length} of ${alive.length} still need a pick` : 'Everyone alive has picked'}</h2>
            {notPickedYet.length > 0 && (
              <>
                <p className="mt-2 leading-relaxed text-ink">{notPickedYet.join(', ')}</p>
                <Link href="/admin/email" className="btn-primary mt-4 px-5">Email these players</Link>
              </>
            )}
          </section>
          <section>
            <h2 className="text-xl font-semibold">{unpaidNames.length ? `${unpaidNames.length} of ${realPlayers.length} haven’t paid` : 'Everyone has paid'}</h2>
            {unpaidNames.length > 0 && <p className="mt-2 leading-relaxed text-ink">{unpaidNames.join(', ')}</p>}
          </section>

          <section>
            <h2 className="text-xl font-semibold">{gradedCount === games.length && games.length ? 'All games graded' : `${games.length - gradedCount} games to grade`}</h2>
            <ul className="mt-2">
              {games.map((g) => (
                <li key={g.id} className="flex min-h-9 items-center justify-between gap-4">
                  <span>{brands[g.away_team]?.shortName ?? g.away_team} at {brands[g.home_team]?.shortName ?? g.home_team}</span>
                  <ResultBadge result={g.result} home={brands[g.home_team]?.shortName ?? g.home_team} away={brands[g.away_team]?.shortName ?? g.away_team} />
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="text-xl font-semibold">Picks so far</h2>
            <ul className="mt-2">
              {pickDistribution.map(({ team, count }) => (
                <li key={team} className="flex min-h-9 items-center justify-between gap-4"><span>{brands[team]?.shortName ?? team}</span><b className="font-semibold tnum">{count}</b></li>
              ))}
              {pickDistribution.length === 0 && <li className="text-muted">No picks yet.</li>}
            </ul>
          </section>
        </div>
      )}

      {tournament && (
        <section>
          <h2 className="text-xl font-semibold">Seed totals</h2>
          <ol className="mt-2 md:columns-2 md:gap-12">
            {seedLeaderboard.filter((p) => p.status === 'alive').slice(0, 20).map((player) => (
              <li key={player.id} className="flex min-h-9 items-center justify-between gap-4"><span className="truncate">{player.full_name}</span><b className="font-semibold tnum">{player.seedTotal}</b></li>
            ))}
          </ol>
        </section>
      )}

      {(slate || !!allWeeks?.length) && (
        <section>
          <h2 className="text-xl font-semibold">Change the day</h2>
          <div className="mt-3 flex flex-wrap items-start gap-4">
            {slate && <AdvanceWeekButton currentSlateDate={slate.slate_date} />}
            {allWeeks && allWeeks.length > 0 && <SetActiveWeek slates={allWeeks} />}
          </div>
        </section>
      )}

      <section>
        <h2 className="text-xl font-semibold">Export</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          <a href="/api/admin/export?type=players" className="btn-secondary px-5">Players (CSV)</a>
          <a href="/api/admin/export?type=picks" className="btn-secondary px-5">Picks (CSV)</a>
        </div>
        {signupAnchor && <p className="mt-6 text-sm text-muted">Sign-ups {signupsClosed ? 'closed' : 'close'} {formatCentralTime(signupAnchor.cutoff)}.</p>}
      </section>
    </div>
  )
}

function ResultBadge({ result, home, away }: { result: string; home: string; away: string }) {
  if (result === 'home_win') return <span className="font-semibold text-ink">{home} won</span>
  if (result === 'away_win') return <span className="font-semibold text-ink">{away} won</span>
  if (result === 'void') return <span className="text-warning">Voided</span>
  if (result !== 'pending') return <span className="font-semibold text-danger">Tie</span>
  return <span className="text-muted">Not graded</span>
}
