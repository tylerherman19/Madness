import { automationEnabled } from './automationConfig'
import { getPoolConfig } from '@/lib/pool'
import { revalidateContest } from '@/lib/revalidateContest'
import { NextResponse } from 'next/server'
import { syncSlateFromEspn } from '@/lib/espnSync'
import { gradeSlatePicks } from '@/lib/grading'
import { loadGamesForSlates, loadPicksForSlates, loadAll } from '@/lib/seasonData'
import type { Slate } from '@/types'
import { serverError, describeError } from '@/lib/alerts'
import { centralClock, orderRecoveryDates, pendingResultProbeDue } from './operationPolicy'

type ResultSlate = Slate & { result_checked_at?: string | null }

export async function syncResults(
  supabase: import('@supabase/supabase-js').SupabaseClient,
  now: Date,
  { grade = true, skipUnchanged = false }: { grade?: boolean; skipUnchanged?: boolean } = {},
) {
  let changed = false
  try {
    const pool = await getPoolConfig(supabase, true)
    const slates = (await loadAll<ResultSlate>(supabase, 'slates', '*')).filter(day => !pool.starts_on || day.slate_date >= pool.starts_on)
    const active = slates.find(slate => slate.is_active)
    if (!active) return NextResponse.json({ ok: true, message: 'No active slate' })
    const today = centralClock(now).date
    const overdue = slates.filter(slate => slate.season_year === active.season_year && slate.slate_date <= today &&
      (slate.is_active || (slate.locks_at && new Date(slate.locks_at) <= now)))
    const ids = overdue.map(slate => slate.id)
    const [storedGames, picks] = await Promise.all([
      loadGamesForSlates(supabase, ids),
      loadPicksForSlates<{ slate_id: string }>(supabase, ids, 'slate_id'),
    ])
    const pickedIds = new Set(picks.map(pick => pick.slate_id))
    // Reconcile stored finals on every overdue period, including days left
    // behind by an interrupted cron. Notifications cannot delay scoring.
    const grading = []
    for (const slate of grade ? overdue : []) {
      if (!pickedIds.has(slate.id)) continue
      grading.push({ slate_id: slate.id, ...await gradeSlatePicks(supabase, slate.id,
        slate.slate_number, storedGames.filter(game => game.slate_id === slate.id && game.result !== 'pending')) })
    }
    // Bound provider work. Keep old unfinished dates recoverable without
    // probing them on every minute reserved for a different, live slate.
    const pending = orderRecoveryDates(overdue.filter(slate => !slate.is_active && (pickedIds.has(slate.id) || slate.slate_date >= active.slate_date) &&
      storedGames.some(game => game.slate_id === slate.id && game.result === 'pending' &&
        (!skipUnchanged || pendingResultProbeDue(game, slate.result_checked_at, now))))
      , automationEnabled())
    // A future active day is valid before the season opens. Result polling
    // must not turn an unpublished future scoreboard into a worker failure.
    const candidates = [...(active.slate_date <= today ? [active] : []), ...pending.slice(0, 3)]
    const reviewGames = new Set<string>()
    // The reason each date failed, so the incident says what to look at
    // instead of only how many dates failed.
    const failures: string[] = []
    for (const slate of candidates) {
      try {
        const sync = await syncSlateFromEspn(supabase, slate.slate_date.replace(/-/g, ''), slate.season_year, { skipUnchanged })
        changed ||= sync.changed === true
        for (const id of sync.reviewGames ?? []) reviewGames.add(id)
        if (!sync.ok || sync.partial?.length) throw new Error(sync.error ?? `Result feed is incomplete (${(sync.partial ?? []).join(', ')})`)
        if (grade) {
          const games = await loadGamesForSlates(supabase, [slate.id])
          grading.push({ slate_id: slate.id, ...await gradeSlatePicks(supabase, slate.id,
            slate.slate_number, games.filter(game => !reviewGames.has(game.id) && game.result !== 'pending')) })
        }
      } catch (error) { failures.push(`${slate.slate_date}: ${describeError(error).slice(0, 200)}`) }
      if (automationEnabled()) {
        const { error } = await supabase.from('slates').update({ result_checked_at: new Date().toISOString() }).eq('id', slate.id)
        if (error) throw error
      }
    }
    if (failures.length) throw new Error(`${failures.length} result date${failures.length === 1 ? '' : 's'} could not be reconciled (${failures.join('; ')}); other dates were processed`)
    if (grade || !skipUnchanged || changed) revalidateContest()
    return NextResponse.json({ ok: true, periods_synced: candidates.length, review_games: [...reviewGames], grading })

  } catch (err) {
    if (skipUnchanged && changed) revalidateContest()
    return serverError('api/cron/sync-results', err)
  }
}
