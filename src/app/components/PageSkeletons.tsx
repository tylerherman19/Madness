import { FIRST_ROWS } from '@/lib/standingsList'
import { Bone, Line, SkeletonRegion, times } from './Skeleton'
import pp from './pp.module.css'

// Loading layouts shared by more than one place. Each is built from the same
// classes as the content it stands in for, so nothing moves when that arrives.

export function TickerSkeleton() {
  return (
    <div className={pp.ticker} aria-hidden="true">
      <div className={pp.tickerSeq}>
        {times(8, (i) => (
          <div key={i} className={pp.tickerGame}>
            <Bone w={44} h={12} />
            <Bone w={120} h={12} />
          </div>
        ))}
      </div>
    </div>
  )
}

// Every admin page is a heading over sections of plain rows.
export function AdminSkeleton() {
  return (
    <SkeletonRegion label="Loading" className="mx-auto max-w-5xl px-4 py-8">
      <Bone w={220} h={40} style={{ marginTop: 8 }} />
      <Bone w={280} h={16} style={{ marginTop: 16 }} />
      <div className="mt-10 grid gap-x-12 gap-y-10 md:grid-cols-2">
        {times(4, (i) => (
          <div key={i}>
            <Bone w={200} h={20} />
            <div className="mt-3">
              {times(4, (j) => (
                <div key={j} className="flex min-h-9 items-center justify-between gap-4"><Bone w={`${38 + ((j * 17 + i * 7) % 24)}%`} h={14} /><Bone w={64} h={14} /></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}

// Stands in for the standings table: on Today's loading screen, and on Today
// itself while the table streams in (then with the real counts, so the rules
// below it do not move when the names arrive).
export function StandingsTableSkeleton({ alive = null, out = null, showSeedTotal = false, picksIn = null, beforeStart = false }: { alive?: number | null; out?: number | null; showSeedTotal?: boolean; picksIn?: string | null; beforeStart?: boolean }) {
  const tabs = ['Alphabetical', 'By team', ...(showSeedTotal ? ['Seed total'] : [])]
  const row = (key: number, eliminated: boolean) => (
    <div className={eliminated ? `${pp.stRow} ${pp.stOut}` : pp.stRow} key={key}>
      <span><Line w={`${42 + ((key * 19) % 26)}%`} /></span>
      {eliminated && <span><Line w={48} /></span>}
      <span><Line w={84} /></span>
    </div>
  )
  const section = (count: number | null, label: string, eliminated: boolean) => (
    <section className={pp.stSection}>
      <div className={pp.stHead}><b>{count ?? <Line w={36} />}</b><span>{label}</span>{!eliminated && picksIn && <small>{picksIn}</small>}</div>
      {times(Math.min(count ?? FIRST_ROWS, FIRST_ROWS), (i) => row(i, eliminated))}
      {(count ?? Infinity) > FIRST_ROWS && <div className={pp.showMore} />}
    </section>
  )
  return (
    <SkeletonRegion label="Loading the standings">
      <div className={pp.toolbar}>
        <div className={pp.tabs} role="tablist">{tabs.map((tab, i) => <button key={tab} type="button" role="tab" disabled aria-selected={i === 0} tabIndex={-1}>{tab}</button>)}</div>
        <label className={pp.search}><span>Find an entry</span><input type="search" disabled placeholder="Find an entry" tabIndex={-1} /></label>
      </div>
      {section(alive, beforeStart ? 'entries' : 'still alive', false)}
      {out !== 0 && !beforeStart && section(out, 'eliminated', true)}
    </SkeletonRegion>
  )
}
