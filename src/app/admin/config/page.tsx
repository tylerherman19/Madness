import { isMarch2027, isMarchCountdown, MARCH_2027_START } from '@/lib/march2027'
import StartTournament from './StartTournament'
import { getDb, getEffectiveNow } from '@/lib/testMode'
import { loadAll, loadGamesForSlates } from '@/lib/seasonData'
import type { Game, Slate } from '@/types'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getAdminSession } from '@/lib/session'
import { getPoolConfig } from '@/lib/pool'
import { capabilitiesFor, copyFor, normalizeRound, MODE_LABEL, STATUS_LABEL } from '@/lib/competition'
import PoolConfigForm from './PoolConfigForm'
import OpenMarch from './OpenMarch'

export const metadata = { title: 'Pool configuration' }

export default async function PoolConfigPage() {
  const isAdmin = await getAdminSession()
  if (!isAdmin) redirect('/admin/login')

  const pool = await getPoolConfig()
  const {data:rule,error:ruleError}=await (await getDb()).from('rule_versions').select('id,frozen_at,configuration,reason').order('frozen_at',{ascending:false}).limit(1).maybeSingle()
  const now = await getEffectiveNow()
  const slates = await loadAll<Slate>(await getDb(), 'slates', '*')
  const futureDays = slates.filter(day => day.locks_at && new Date(day.locks_at) > now)
  const games = await loadGamesForSlates<Game>(await getDb(), futureDays.map(day => day.id))
  const opening = futureDays.find(day => day.season_year === 2027 && day.slate_date === MARCH_2027_START)
  const march = opening
    ? await (await getDb()).rpc('march_2027_opening_ready', { p_slate: opening.id })
    : null
  const futureSlates = futureDays.filter(day => {
    if (pool.season_year === 2027 && day.season_year !== 2027) return false
    if (day.season_year === 2027) return day.id === opening?.id && march?.data === true
    const schedule = games.filter(game => game.slate_id === day.id)
    return schedule.length > 0 && schedule.every(game => normalizeRound(game.round_label) && game.result === 'pending' && game.status_state === 'pre')
  }).sort((a, b) => a.slate_date.localeCompare(b.slate_date))
  const caps = capabilitiesFor(pool.competition_mode)
  const copy = copyFor(pool.competition_mode)

  // No id means there is no pools row behind this screen — the migration
  // hasn't been applied. Say so plainly instead of rendering a form whose
  // every save would fail.
  const unconfigured = !pool.id

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-8">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          Pool Configuration
        </h1>
        <p className="mt-1" style={{ color: 'var(--muted)' }}>
          {pool.name} · {MODE_LABEL[pool.competition_mode]} · {STATUS_LABEL[pool.status]} · Season{' '}
          {pool.season_year}
        </p>
      </div>

      <section><h2>Rule version</h2>{ruleError?<p>Rule version unavailable.</p>:rule?<><p>{rule.id} · frozen {rule.frozen_at}</p><p>{rule.reason}. Rule changes require a reviewed amendment; existing accepted receipts retain their rule version.</p></>:<p>Not frozen yet. The first accepted pick freezes the effective contest rules.</p>}</section>
      {unconfigured ? (
        <div className="rounded-xl border border-warning/40 bg-surface p-4">
          <p className="font-medium text-warning">No pool row found.</p>
          <p className="mt-1 text-sm text-muted">
            Apply <code>supabase/migrations/017_pool_configuration.sql</code> against the project,
            then reload this page. Until then the app runs on the Regular Season defaults shown
            below.
          </p>
        </div>
      ) : (
        <PoolConfigForm pool={pool} />
      )}

      {isMarchCountdown(pool) && (
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="font-semibold">Counting down to March 18</h2>
          <p className="mt-1 text-sm text-muted">Players see only the home page, with a countdown, and new players can join. Picks open by themselves once all 16 March 18 games have confirmed teams, seeds and tip times, which is usually the night of March 17. You can switch back to Regular Season until then.</p>
          <OpenMarch />
        </section>
      )}

      {pool.id && !isMarch2027(pool) && <StartTournament poolId={pool.id} slates={futureSlates} march2027={pool.season_year === 2027} />}

      {/* What the current format turns on. Reading the capability table back
          to the administrator is the fastest way to answer "what does this
          setting actually do". */}
      <section className="rounded-xl border border-line bg-surface p-5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">
          Active in {MODE_LABEL[pool.competition_mode]}
        </p>
        <p className="mt-2 text-sm text-muted">{copy.blurb}</p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          <Capability on={caps.showSeeds} label="Tournament seeds" />
          <Capability on={caps.showRegions} label="Regions" />
          <Capability on={caps.showTournamentRounds} label="Tournament rounds" />
          <Capability on={caps.groupScheduleByRound} label="Schedule grouped by round" />
          <Capability on={caps.showTournamentHeader} label="Round header with survivor counts" />
          <Capability on={caps.labelPicksByRound} label="Pick history labelled by round" />
          <Capability on={caps.showPollRank} label="AP Top 25 context" />
          <Capability on={caps.showSeedTotal} label="Seed-total tiebreak" />
        </ul>
        <p className="mt-4 text-xs text-muted">
          Supporting line under the wordmark:{' '}
          <span className="text-ink">Pick and Pray: {copy.tagline}</span>
        </p>
      </section>

      <div className="flex flex-wrap gap-4 text-sm">
        <Link href="/admin" className="text-accent-strong underline">
          ← Admin dashboard
        </Link>
        <Link href="/admin/schedule" className="text-accent-strong underline">
          Schedule
        </Link>
      </div>
    </div>
  )
}

function Capability({ on, label }: { on: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <span
        aria-hidden
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{ background: on ? 'var(--success)' : 'var(--line-strong)' }}
      />
      <span style={{ color: on ? 'var(--ink)' : 'var(--muted)' }}>{label}</span>
      <span className="sr-only">{on ? 'enabled' : 'disabled'}</span>
    </li>
  )
}
