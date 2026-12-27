import type { PoolConfig } from '@/lib/competition'
import { MARCH_2027_FIRST_TIP } from '@/lib/march2027'
import type { ContestUpdate } from '@/lib/contestUpdatePolicy'
import LoginForm from '../login/LoginForm'
import ContestRefresh from './ContestRefresh'
import MarchClock from './MarchClock'
import Link from './PoolLink'
import PoolShell from './PoolShell'
import s from './pp.module.css'

const POLL_FROM = Date.parse(MARCH_2027_FIRST_TIP) - 2 * 86_400_000

// The whole site between the switch to March Madness and the first pick day:
// a countdown and a login. It turns into the pool by itself when picks open.
export default function MarchCountdown({ pool, account, signupsClosed, now, refresh }: {
  pool: PoolConfig
  account: string | null
  signupsClosed: boolean
  now: Date
  refresh: { sandbox: boolean; view: 'board' | 'pick'; initial: ContestUpdate | null }
}) {
  const serverNow = now.toISOString()
  const over = now.getTime() >= Date.parse(MARCH_2027_FIRST_TIP)
  return (
    <PoolShell mode={pool.competition_mode} seasonYear={pool.season_year} account={account} pick="none" hideAction signupsClosed={signupsClosed} countdown width="narrow">
      {/* Nothing changes for weeks, so an open page asks for news only once March 18 is near. */}
      {now.getTime() >= POLL_FROM && <ContestRefresh {...refresh} serverNow={serverNow} deadline={MARCH_2027_FIRST_TIP} />}
      <h1 className={s.title}>March Madness 2027</h1>
      <p className={s.subtitle}>First games Thursday, March 18</p>
      {over ? <p className={s.notice}>The games are here. Picks will open shortly.</p> : <MarchClock until={MARCH_2027_FIRST_TIP} serverNow={serverNow} />}
      {account ? (
        <section className={s.homeSection} aria-label="Your entry">
          <div className={s.sectionHead}><h2>You’re in, {account}</h2></div>
          <p className={s.ruleShort}>Picks open here once the March 18 matchups are set, usually the night before.</p>
        </section>
      ) : (
        <section className={`${s.homeSection} ${s.authForm}`} aria-label="Log in">
          <div className={s.sectionHead}><h2>Log in</h2></div>
          <div className={s.authBody}><LoginForm /></div>
          <ul className={s.authLinks}>
            <li><Link href="/forgot-pin">Forgot your password?</Link></li>
            {!signupsClosed && <li><span>New to the pool? <Link href="/signup">Join the pool</Link></span></li>}
          </ul>
        </section>
      )}
    </PoolShell>
  )
}
