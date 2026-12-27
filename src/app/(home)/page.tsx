import { Suspense } from 'react'
import { pageMetadata } from '@/lib/site'
import { getContestCore, getContestStandings, type ContestCore } from '@/lib/dashboard'
import { haveSignupsClosedCached } from '@/lib/season'
import { getPoolConfig } from '@/lib/pool'
import { isMarchCountdown } from '@/lib/march2027'
import { getEffectiveNow } from '@/lib/testMode'
import { getContestRefreshProps } from '@/lib/contestUpdate'
import { slateDeadline } from '@/lib/deadline'
import { loadViewer, type MyPick } from '@/lib/myEntry'
import { buildTimeline } from '@/lib/timeline'
import { brandFor } from '@/lib/teamBrand'
import { capabilitiesFor, sharedRoundPickQuota } from '@/lib/competition'
import { dayTitle, longDate } from '@/lib/poolTheme'
import MarchCountdown from '../components/MarchCountdown'
import PoolShell from '../components/PoolShell'
import ContestRefresh from '../components/ContestRefresh'
import LockCountdown from '../components/LockCountdown'
import LocalTime from '../components/LocalTime'
import Link from '../components/PoolLink'
import TeamLogo from '../components/TeamLogo'
import StandingsTable from '../components/StandingsTable'
import { StandingsTableSkeleton } from '../components/PageSkeletons'
import RulesSection from '../components/RulesSection'
import SurvivalTimeline from '../components/SurvivalTimeline'
import ScrollToHash from '../components/ScrollToHash'
import { buildStandingsRows } from '@/lib/standingsRows'
import { pickStateOf, pickProgress } from '@/lib/viewerState'
import type { StandingRow } from '@/types'
import s from '../components/pp.module.css'

// Signed-in players see their own entry here, so the page renders per request.
export const dynamic = 'force-dynamic'

export const metadata = pageMetadata('Today', 'Today in the Pick and Pray college basketball survivor pool.', '/', true)

export default async function Today() {
  // Your own picks are read alongside the session check and the pool's data
  // rather than after them.
  const [data, closed, { session, picks: allMyPicks }, refreshProps] = await Promise.all([
    getContestCore(),
    haveSignupsClosedCached(),
    loadViewer(),
    getContestRefreshProps('board'),
  ])
  const pool = data?.pool ?? (await getPoolConfig())
  if (isMarchCountdown(pool)) {
    return <MarchCountdown pool={pool} players={data?.players ?? null} session={session} signupsClosed={closed} now={await getEffectiveNow()} refresh={refreshProps} />
  }
  // The standings are built from shared entries kept in memory, so they are
  // normally in hand with the page; only when they are still loading does the
  // table stream in behind its placeholder.
  const standingsRead = data ? getContestStandings(data) : Promise.resolve(null)
  const ready = await Promise.race([
    standingsRead.then((standings) => ({ standings })),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 0)),
  ])
  const mode = pool.competition_mode
  const tournament = capabilitiesFor(mode).showTournamentRounds
  const brands = data?.teamBrands ?? {}
  const name = (team: string) => brandFor(team, brands).shortName

  const slate = data?.slate ?? null
  const periods = data?.periods ?? []
  const period = data?.currentPeriod ?? null
  const dayNumber = period ? periods.findIndex((p) => p.id === period.id) + 1 : 0
  const lock = slate ? slateDeadline(slate, data?.slateGames ?? []) : null
  const lockIso = lock?.toISOString() ?? null
  const now = data?.now ?? (await getEffectiveNow())
  const revealed = lock ? lock <= now : false
  // When picks close. The same instant, except on Elite Eight Sunday: the pair
  // closed on Saturday while Sunday's teams stay hidden until Sunday's tip.
  const locked = data?.picksLocked ?? false
  const pickLockIso = data?.pickLock?.toISOString() ?? null

  // The signed-in player's own entry.
  const me = session ? data?.players.find((player) => player.id === session.player_id) ?? null : null
  const todayPicks: MyPick[] = session && slate ? allMyPicks.filter((p) => data?.pickDays.includes(p.slateId)) : []
  const progress = pickProgress(allMyPicks, slate?.id ?? null, periods, (round) => sharedRoundPickQuota(mode, pool.pick_frequency, round as Parameters<typeof sharedRoundPickQuota>[2]))

  const alive = data?.aliveCount ?? 0
  const total = data?.totalPlayers ?? 0
  // Before the first game: the pool is open but the first pick day has not locked. contest.started
  // is not used here: in March Madness it stays false until the 1st Round is graded.
  const beforeStart = dayNumber === 1 && !locked
  const submitted = data?.picksMade ?? 0
  const eliminatedBySlate = new Map<number, number>()
  for (const player of data?.players ?? []) {
    if (player.status === 'eliminated' && player.elimination_slate != null) {
      eliminatedBySlate.set(player.elimination_slate, (eliminatedBySlate.get(player.elimination_slate) ?? 0) + 1)
    }
  }
  const timeline = buildTimeline({ periods, currentId: slate?.id ?? null, totalEntries: total, aliveCount: alive, eliminatedBySlate, tournament })
  const timelineMax = Math.max(1, total)

  const entryState = !me
    ? null
    : me.status === 'eliminated'
      ? { text: 'Eliminated', tone: s.red }
      : todayPicks.length === 0
        ? { text: locked ? 'No pick at lock' : 'No pick submitted', tone: s.amber }
        : todayPicks.some((p) => p.autoAssigned)
          ? { text: 'Auto-assigned at lock', tone: s.amber }
          : locked
            ? { text: todayPicks.length === 1 ? 'Pick locked' : 'Picks locked', tone: s.gray }
            : progress.made < progress.required
              ? { text: `${progress.made} of ${progress.required} picks saved`, tone: s.amber }
              : { text: todayPicks.length === 1 ? 'Pick saved' : 'Picks saved', tone: s.gray }
  const myTeamText = todayPicks.map((p) => name(p.team)).join(', ')
  // The same names the header uses for the same actions.
  const pick = session
    ? pickStateOf({ hasSlate: !!slate, eliminated: me?.status === 'eliminated', locked, hasPick: todayPicks.length > 0, ...progress })
    : undefined
  const action = !pick || pick === 'none'
    ? null
    : pick === 'eliminated' || pick === 'locked'
      ? { href: '/sweat', label: 'View picks' }
      : { href: '/pick', label: pick === 'submitted' ? 'Change pick' : pick === 'partial' ? `Make pick ${progress.made + 1}` : 'Make your pick' }

  const standingsProps = {
    dayLabel: period ? `Day ${dayNumber}` : 'Today',
    hiddenUntil: slate && !revealed ? lockIso : null,
    showSeedTotal: capabilitiesFor(mode).showSeedTotal,
    signupsClosed: closed,
    beforeStart,
    picksIn: slate && !locked ? `${submitted} of ${alive} picks in` : null,
  }

  return (
    <PoolShell
      mode={mode}
      seasonYear={pool.season_year}
      account={session?.full_name ?? null}
      pick={pick}
      // The entry strip below carries the page's action (or log in).
      hideAction={!session || !!(me && action)}
      signupsClosed={closed}
    >
      <ContestRefresh {...refreshProps} deadline={lockIso} serverNow={now.toISOString()} refreshPersonalOnFocus={!!session} />
      <ScrollToHash />
      <h1 className={s.title}>{!period ? 'No games scheduled' : beforeStart ? 'Picks are open' : dayTitle(period.round, dayNumber)}</h1>
      {period && <p className={s.subtitle}>{beforeStart ? `First games ${longDate(period.date)}` : longDate(period.date)}</p>}
      {!data && <p role="status" className={s.notice}>Pool data is unavailable. Refresh to try again.</p>}

      <section className={s.hero} aria-label={session && entryState ? 'Pool and your pick' : 'Pool'}>
        {session && entryState && total > 0 && (
          <p className={s.heroAlive}><b className={s.bigNum}>{alive}</b> <span className={s.bigSub}>{beforeStart ? (alive === 1 ? 'entry' : 'entries') : `alive of ${total}`}</span></p>
        )}
        <div className={s.heroMain}>
          {!session || !entryState ? (
            <b className={s.heroTeam}>{beforeStart ? `${total} entries so far` : `${alive} of ${total} still alive`}</b>
          ) : (
            <>
              {myTeamText && todayPicks.length === 1 && <TeamLogo team={todayPicks[0].team} brands={brands} size={44} />}
              <span>
                <b className={`${s.heroTeam} ${!myTeamText && !locked ? s.clockSoon : ''}`}>{myTeamText || entryState.text}</b>
                {myTeamText && <small className={s.heroNote}>{entryState.text}</small>}
              </span>
            </>
          )}
        </div>
        {pickLockIso && !locked && (
          <div className={s.heroLock}>
            <small className={s.heroNote}>Locks at <LocalTime iso={pickLockIso} /></small>
            <LockCountdown deadline={pickLockIso} serverNow={now.toISOString()} className={s.heroClock} soonClassName={s.clockSoon} />
          </div>
        )}
        {session
          ? action && <Link className={s.cta} href={action.href} ahead={action.href === '/pick' ? 1_000 : undefined}>{action.label}</Link>
          : <Link className={s.cta} href={closed ? '/login' : '/signup'}>{closed ? 'Log in' : 'Join pool'}</Link>}
      </section>

      {timeline.length > 1 && !beforeStart && <SurvivalTimeline columns={timeline} max={timelineMax} />}

      <section id="standings" className={s.homeSection} aria-label="Standings">
        <div className={s.sectionHead}><h2>Standings</h2></div>
        {data && ready ? (
          <StandingsBlock standings={ready.standings} core={data} meId={session?.player_id} myTeams={todayPicks.map((p) => p.team)} {...standingsProps} />
        ) : data ? (
          // Everything above is built from today's data; the table may need the
          // season's finished days, so it can stream in behind a same-size placeholder.
          <Suspense fallback={<StandingsTableSkeleton alive={alive} out={total - alive} showSeedTotal={standingsProps.showSeedTotal} picksIn={standingsProps.picksIn} />}>
            <TodayStandings core={data} meId={session?.player_id} myTeams={todayPicks.map((p) => p.team)} {...standingsProps} />
          </Suspense>
        ) : (
          <StandingsTable alive={[]} out={[]} outLabels={{}} teamBrands={{}} {...standingsProps} />
        )}
      </section>

      <RulesSection pool={pool} />
    </PoolShell>
  )
}

type StandingsTableProps = {
  core: ContestCore
  meId: string | undefined
  myTeams: string[]
  dayLabel: string
  hiddenUntil: string | null
  showSeedTotal: boolean
  signupsClosed: boolean
  beforeStart: boolean
  picksIn: string | null
}

function StandingsBlock({ standings, core, meId, myTeams, ...table }: StandingsTableProps & { standings: StandingRow[] | null }) {
  if (!standings) return <p role="status" className={s.notice}>Standings are unavailable. Refresh to try again.</p>
  const rows = buildStandingsRows({ standings, periods: core.periods, meId, myTeams, brands: core.teamBrands, showSeedTotal: table.showSeedTotal })
  return <StandingsTable alive={rows.alive} out={rows.out} outLabels={rows.outLabels} teamBrands={rows.teamBrands} {...table} />
}

async function TodayStandings(props: StandingsTableProps) {
  return <StandingsBlock standings={await getContestStandings(props.core)} {...props} />
}
