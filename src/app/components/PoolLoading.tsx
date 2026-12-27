'use client'

import { themeStyle } from '@/lib/poolTheme'
import SiteHeader from './SiteHeader'
import { CarriedTicker } from './LiveTicker'
import { StandingsTableSkeleton } from './PageSkeletons'
import { useRememberedMode } from './PoolMode'
import { Bone, Line, SkeletonRegion, times } from './Skeleton'
import { useViewer } from './useViewer'
import s from './pp.module.css'

type Variant = 'today' | 'pick' | 'sweat' | 'schedule' | 'grid' | 'page'

// Loading screens for the pool pages. Each uses its page's own classes and any
// words that never change (the title, the section names), in the last mode the
// visitor saw, so the page fills in where it stands instead of jumping.
export default function PoolLoading({ variant = 'page' }: { variant?: Variant }) {
  const { mode, countdown } = useRememberedMode()
  // While waiting for March every pool page is the countdown.
  const Body = countdown && variant !== 'page' ? CountdownBody : BODIES[variant]
  return (
    <div className={s.shell} style={themeStyle(mode)}>
      {/* These pages carry their own action, so the header shows none. */}
      <SiteHeader hideAction={variant === 'today' || variant === 'pick' || variant === 'page'} />
      {variant !== 'page' && !countdown && <CarriedTicker />}
      <main id="main" className={`${s.main} ${variant === 'page' ? s.mainNarrow : ''}`}><Body /></main>
    </div>
  )
}

const BODIES: Record<Variant, () => React.ReactNode> = { today: TodayBody, pick: PickBody, sweat: SweatBody, schedule: ScheduleBody, grid: GridBody, page: FormBody }

function TodayBody() {
  const viewer = useViewer()
  // Signed out, the panel has one line and a button. Unknown looks signed in.
  const signedOut = viewer?.name === null
  return (
    <SkeletonRegion label="Loading the pool">
      <div className={s.title}><Line w={220} /></div>
      <div className={s.subtitle}><Line w={170} /></div>
      <HeroBones signedOut={signedOut} />
      <div className={s.timeline}>
        <div className={s.timelineHead}><h2>Entries left after each day</h2></div>
        <div className={s.tlBars} style={SIX}>{times(6, (i) => <div className={s.tlCol} data-state="done" key={i}><span className={s.tlBar} style={{ '--r': .9 - i * .1 } as React.CSSProperties} /></div>)}</div>
        <div className={s.tlLabels} style={SIX}>{times(6, (i) => <div className={s.tlLabel} key={i}><Line w="60%" /><small><Line w="50%" /></small></div>)}</div>
      </div>
      <div className={s.homeSection}>
        <div className={s.sectionHead}><h2>Standings</h2></div>
        <StandingsTableSkeleton />
      </div>
    </SkeletonRegion>
  )
}
function HeroBones({ signedOut = false, action = true }: { signedOut?: boolean; action?: boolean }) {
  return (
    <div className={s.hero}>
      {!signedOut && <div className={s.heroAlive}><b className={s.bigNum}><Line w={64} /></b><span className={s.bigSub}><Line w={84} /></span></div>}
      <div className={s.heroMain}><b className={s.heroTeam}><Line w={150} /></b></div>
      <div className={s.heroLock}>
        <small className={s.heroNote}><Line w={110} /></small>
        <span className={s.heroClock}><Line w={110} /></span>
      </div>
      {action && <span className={`skeleton ${s.cta}`} />}
    </div>
  )
}
const SIX = { gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }

function CountdownBody() {
  const signedOut = useViewer()?.name === null
  return (
    <SkeletonRegion label="Loading the countdown">
      <h1 className={s.title}>March Madness 2027</h1>
      <p className={s.subtitle}>First games Thursday, March 18</p>
      <HeroBones action={signedOut} />
      <div className={s.homeSection}>
        <div className={s.sectionHead}><h2>Standings</h2></div>
        <StandingsTableSkeleton beforeStart />
      </div>
    </SkeletonRegion>
  )
}

function PickBody() {
  return (
    <SkeletonRegion label="Loading your pick">
      <div className={s.withDock}>
        <div className={s.pickHeader}>
          <div>
            <div className={s.title}>Choose a team</div>
            <div className={s.subtitle}><Line w={190} /></div>
          </div>
          <div className={s.lockBox}><span><Line w={120} /></span><span className={s.lockClock}><Line w={90} /></span></div>
        </div>
        <div className={s.mobileLock}><span><Line w={130} /></span><b><Line w={90} /></b></div>
        <div className={s.split} style={{ marginTop: 24 }}>
          <div className={s.pickGrid}>
            {times(8, (i) => (
              <div className={s.pickGame} key={i}>
                <div className={s.pickMeta}><b><Line w={64} /></b></div>
                {times(2, (j) => (
                  <div className={s.teamBtn} key={j}><span className={s.teamTag} /><Bone w={26} h={26} round /><span className={s.teamName}><Line w={`${44 + ((i * 11 + j * 17) % 28)}%`} /></span></div>
                ))}
              </div>
            ))}
          </div>
          <div className={s.aside}>
            <div className={s.pickPanel}>
              <div className={s.asideHead}><h2>Your pick</h2></div>
              <div className={s.pickCard}><div className={s.cardTeamRow}><div className={s.cardTeam}><Line w={160} /></div></div></div>
              <button type="button" className={s.cta} disabled>Submit pick</button>
            </div>
            <div className={s.sub}>
              <h3>Teams you’ve used</h3>
              {times(4, (i) => <div className={s.usedRow} key={i}><span className={s.teamLine}><Bone w={18} h={18} round /><Line w={90} /></span><Line w={72} /></div>)}
            </div>
          </div>
        </div>
        <div className={s.dock}><span><b><Line w={150} /></b></span></div>
      </div>
    </SkeletonRegion>
  )
}

function GameCards({ count, className = '' }: { count: number; className?: string }) {
  return (
    <div className={`${s.pickGrid} ${s.gameGrid}`}>
      {times(count, (i) => (
        <div className={`${s.pickGame} ${className}`} key={i}>
          <div className={s.pickMeta}><b><Line w={56} /></b></div>
          <div>
            {times(2, (j) => (
              <div className={s.scoreLine} key={j}><Bone w={26} h={26} round /><span className={s.teamName}><Line w={90 + ((i * 23 + j * 31) % 60)} /></span></div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function SweatBody() {
  return (
    <>
      <div className={s.sweatHead}>
        <div>
          <h1 className={s.title}>Sweat board</h1>
          <div className={s.subtitle}><Line w={190} /></div>
        </div>
      </div>
      <SweatBoardSkeleton />
    </>
  )
}

// The sweat board's own placeholder while its live feed loads.
export function SweatBoardSkeleton() {
  return (
    <SkeletonRegion label="Loading the sweat board">
      <div className={s.youBar}>
        <div className={s.youMain}>
          <div>
            <div className={s.cellLabel}><Line w={64} /></div>
            <div className={s.youTeam}><Line w={150} /></div>
            <div className={s.youLine}><Line w={170} /></div>
          </div>
        </div>
      </div>
      <div className={s.poolSweat}>
        <div className={s.poolHead}><h2>Pool sweat</h2></div>
        <ul className={s.sumGrid}>
          {['Won', 'Leading', 'Trailing', 'To play', 'Lost'].map((label) => <li key={label}><span className={s.sumNum}><Line w={22} /></span><span className={s.sumLabel}>{label}</span></li>)}
        </ul>
      </div>
      <GameCards count={6} />
    </SkeletonRegion>
  )
}

function ScheduleBody() {
  return (
    <>
      <h1 className={s.title}>Schedule</h1>
      <SkeletonRegion label="Loading the schedule">
        <div className={s.toolbar}>
          <div className={`${s.tabs} ${s.dayTabs}`}>{times(7, (i) => <button type="button" disabled tabIndex={-1} key={i}><Line w={46} /></button>)}</div>
          <label className={s.search}><input type="search" disabled placeholder="Find a team" tabIndex={-1} /></label>
        </div>
        <div style={{ marginTop: 24 }}>
          <div className={s.sectionHead}><h2><Line w={120} /></h2></div>
          <GameCards count={12} className={s.schedGame} />
        </div>
      </SkeletonRegion>
    </>
  )
}

function GridBody() {
  return (
    <>
      <div className={s.pickHeader}>
        <div><h1 className={s.title}>Pick grid</h1></div>
        <a href="/api/grid/export" className={`${s.cta} ${s.ctaQuiet}`} style={{ width: 'auto', padding: '0 20px', height: 44 }}>Export to Excel</a>
      </div>
      <SkeletonRegion label="Loading the pick grid">
        <div className={s.gridTools} />
        <div className={s.gridFrame}>
          <div className={s.gridWrap} style={{ overflow: 'hidden' }}>
            <table className={s.gridTable}>
              <thead><tr><th>Entry</th>{times(8, (i) => <th key={i}><Line w={38} /><small><Line w={38} /></small></th>)}</tr></thead>
              <tbody>
                {times(14, (r) => <tr key={r}><th><Line w={`${56 + ((r * 13) % 30)}%`} /></th>{times(8, (i) => <td key={i}><span className={s.teamLine}><Bone w={18} h={18} round /><Line w={30} /></span></td>)}</tr>)}
              </tbody>
            </table>
          </div>
        </div>
      </SkeletonRegion>
    </>
  )
}

// Sign-in, sign-up and the other one-form pages.
function FormBody() {
  return (
    <SkeletonRegion label="Loading" className={s.authForm}>
      <div className={s.title}><Line w={170} /></div>
      <div className={s.authBody}>
        <div className="space-y-5">
          {times(2, (i) => <div key={i}><div className="mb-2 text-sm"><Line w={70} /></div><Bone h={44} /></div>)}
          <Bone h={48} />
        </div>
      </div>
    </SkeletonRegion>
  )
}
