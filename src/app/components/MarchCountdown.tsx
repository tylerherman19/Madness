import type { ContestCore } from '@/lib/dashboard'
import { MARCH_2027_FIRST_TIP } from '@/lib/march2027'
import type { PoolConfig } from '@/lib/competition'
import type { ContestUpdate } from '@/lib/contestUpdatePolicy'
import type { SessionPayload } from '@/types'
import ContestRefresh from './ContestRefresh'
import Link from './PoolLink'
import LockCountdown from './LockCountdown'
import PoolShell from './PoolShell'
import RulesSection from './RulesSection'
import ScrollToHash from './ScrollToHash'
import StandingsTable from './StandingsTable'
import s from './pp.module.css'

const POLL_FROM = Date.parse(MARCH_2027_FIRST_TIP) - 2 * 86_400_000

// The home page between the switch to March Madness and the first pick day.
// The same page as every other day, with the countdown where the lock time
// goes. It turns into the pool by itself when picks open.
export default function MarchCountdown({ pool, players, session, signupsClosed, now, refresh }: {
  pool: PoolConfig
  // The shared, cached entries. Null when they can't be read.
  players: ContestCore['players'] | null
  session: SessionPayload | null
  signupsClosed: boolean
  now: Date
  refresh: { sandbox: boolean; view: 'board' | 'pick'; initial: ContestUpdate | null }
}) {
  const serverNow = now.toISOString()
  const over = now.getTime() >= Date.parse(MARCH_2027_FIRST_TIP)
  const total = players?.length ?? 0
  const rows = (players ?? []).map((player) => (player.id === session?.player_id ? { n: player.full_name, me: 1 as const } : player.full_name))
  return (
    <PoolShell mode={pool.competition_mode} seasonYear={pool.season_year} account={session?.full_name ?? null} pick="none" hideAction signupsClosed={signupsClosed} countdown>
      {/* Nothing changes for weeks, so an open page asks for news only once March 18 is near. */}
      {now.getTime() >= POLL_FROM && <ContestRefresh {...refresh} serverNow={serverNow} deadline={MARCH_2027_FIRST_TIP} />}
      <ScrollToHash />
      <h1 className={s.title}>March Madness 2027</h1>
      <p className={s.subtitle}>First games Thursday, March 18</p>

      <section className={s.hero} aria-label="Pool">
        {players && <p className={s.heroAlive}><b className={s.bigNum}>{total}</b> <span className={s.bigSub}>{total === 1 ? 'entry' : 'entries'}</span></p>}
        <div className={s.heroMain}>
          <span>
            <b className={s.heroTeam}>{session ? 'You’re in' : over ? 'Picks open shortly' : 'Picks open in March'}</b>
            {session && <small className={s.heroNote}>{over ? 'Picks open shortly' : 'Picks open in March'}</small>}
          </span>
        </div>
        {!over && (
          <div className={s.heroLock}>
            <small className={s.heroNote}>First game in</small>
            <LockCountdown deadline={MARCH_2027_FIRST_TIP} serverNow={serverNow} className={s.heroClock} />
          </div>
        )}
        {!session && (
          <div className={s.heroActions}>
            {!signupsClosed && <Link className={s.cta} href="/signup">Join the pool</Link>}
            <Link className={signupsClosed ? s.cta : `${s.cta} ${s.ctaQuiet}`} href="/login">Log in</Link>
          </div>
        )}
      </section>

      <section id="standings" className={s.homeSection} aria-label="Standings">
        <div className={s.sectionHead}><h2>Standings</h2></div>
        {players && !total ? <p className={s.ruleShort}>Entries appear here when players join.</p> : players
          ? <StandingsTable alive={rows} out={[]} outLabels={{}} teamBrands={{}} dayLabel="Day 1" hiddenUntil={null} showSeedTotal={false} beforeStart />
          : <p role="status" className={s.notice}>Standings are unavailable. Refresh to try again.</p>}
      </section>

      <RulesSection pool={pool} />
    </PoolShell>
  )
}
