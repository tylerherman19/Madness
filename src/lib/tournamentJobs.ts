import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { syncResults } from './syncResults'
import { runAutoAssignNow } from './autoAssign'
import { advanceSlate } from './advanceSlate'
import { queueReminders } from './reminders'
import { deliverNotifications } from './notificationWorker'
import { centralClock, reminderWindow } from './operationPolicy'
import { syncSlateFromEspn } from './espnSync'
import { getPoolConfig } from './pool'
import { gradeSlatePicks } from './grading'
import { loadAll, loadGamesForSlates } from './seasonData'
import { selectAllIn } from './db'
import { isMarch2027, isMarchCountdown, MARCH_2027_DAYS, MARCH_2027_START, ELITE_2027_SATURDAY, ELITE_2027_SUNDAY } from './march2027'
import type { Slate } from '@/types'
import { revalidateContest } from './revalidateContest'
import { openMarch } from './openMarch'
import { resolveRecoveredForWorkload } from './incidents'

export const WORKLOADS = [
  'schedule',
  'results',
  'grading',
  'assignment',
  'advance',
  'reminders',
  'campaigns',
  'delivery',
  'integrity',
  'retention',
] as const
export type Workload = (typeof WORKLOADS)[number]
const interval: Record<Workload, number> = {
  schedule: 900,
  results: 60,
  grading: 60,
  assignment: 10,
  advance: 60,
  reminders: 60,
  campaigns: 5,
  delivery: 1,
  integrity: 300,
  retention: 86400,
}

const BATCH_WORK_WINDOW_MS = 75_000
const BATCH_DELIVERY_WINDOW_MS = 12_000

async function dueWorkloads(db: SupabaseClient): Promise<Workload[]> {
  const { data, error } = await db.rpc('madness_due_work')
  if (error) throw error
  if (!Array.isArray(data) || !data.every(kind => WORKLOADS.includes(kind as Workload))) {
    throw new Error('Invalid due workload list')
  }
  return data as Workload[]
}

export async function runDueTournamentJobs(
  db: SupabaseClient,
  reportJobFailure: (kind: Workload, error: unknown) => Promise<unknown>,
  clock = Date.now,
) {
  const stopStartingAt = clock() + BATCH_WORK_WINDOW_MS
  const attempted = new Set<Workload>()
  const failed: Workload[] = []
  let due = await dueWorkloads(db)
  while (due.length && clock() < stopStartingAt) {
    const kind = due[0]
    attempted.add(kind)
    try {
      await runTournamentJob(db, kind, new Date(clock()), { batch: true })
    } catch (error) {
      failed.push(kind)
      await reportJobFailure(kind, error)
    }

    // A newly saved result or assignment can make grading due in this same
    // invocation. Grading and reminders can also create delivery work.
    if (clock() < stopStartingAt && (kind === 'results' || kind === 'schedule' ||
      kind === 'assignment' || kind === 'advance' || kind === 'grading' ||
      kind === 'reminders' || kind === 'campaigns')) {
      due = await dueWorkloads(db)
    }
    due = due.filter(workload => !attempted.has(workload))
  }
  return { attempted: [...attempted], failed, deferred: due }
}

type QueuedGrade = { slate_id: string; revision: string }

async function gradingInput(
  db: SupabaseClient,
  pool: Awaited<ReturnType<typeof getPoolConfig>>,
  batch: boolean,
  now: Date,
) {
  if (batch) {
    const { data, error } = await db.rpc('madness_grading_queue')
    if (error) throw error
    const queue = (data ?? []) as QueuedGrade[]
    const slates = await selectAllIn<Slate>(queue.map(item => item.slate_id), (ids, from, to) =>
      db.from('slates').select('*').in('id', ids).order('id').range(from, to))
    const byId = new Map(slates.map(slate => [slate.id, slate]))
    return queue.map(({ slate_id, revision }) => {
      const slate = byId.get(slate_id)
      if (!slate) throw new Error('A queued grading slate could not be loaded')
      return { slate, revision }
    })
  }
  const slates = await loadAll<Slate>(db, 'slates', '*')
  const today = centralClock(now).date
  return slates.filter(slate => slate.season_year === pool.season_year && slate.slate_date <= today &&
    (!pool.starts_on || slate.slate_date >= pool.starts_on)).map(slate => ({ slate, revision: null }))
}

// Stable keys and durable next_attempt_at survive missed/late scheduler invocations.
export async function runTournamentJob(
  db: SupabaseClient,
  kind: Workload,
  now = new Date(),
  { batch = false }: { batch?: boolean } = {},
) {
  const key = `recurring:${kind}`
  const { data: token, error } = await db.rpc('claim_operation', {
    p_key: key,
    p_seconds: 240,
  })
  if (error) throw error
  if (!token) return { claimed: false }
  let contestChanged = false
  try {
    let progress: unknown = {}
    // Supabase selects the cadence before dispatch. A duration of 60 seconds
    // after completion would miss every second one-minute tick.
    // Results are read every other minute: each run costs about 23 logged
    // database requests, and the free plan's logs are limited too.
    let successInterval = !batch ? interval[kind] : kind === 'results' ? 90 : 1
    if (kind === 'results') {
      const response = await syncResults(db, now, { grade: false, skipUnchanged: batch })
      progress = await response.json()
      if (!response.ok) throw new Error('Result synchronization delayed')
    } else if (kind === 'grading') {
      const pool = await getPoolConfig(db, true)
      const due = await gradingInput(db, pool, batch, now)
      const games = await loadGamesForSlates(
        db,
        due.map(({ slate }) => slate.id),
      )
      const results = []
      for (const { slate, revision } of due) {
        const dayGames = games.filter(g => g.slate_id === slate.id)
        results.push(await gradeSlatePicks(db, slate.id, slate.slate_number,
          dayGames.filter(game => game.result !== 'pending')))
        contestChanged = true
        if (isMarch2027(pool) && (slate.is_active || revision) &&
            dayGames.length && dayGames.every(game => game.result !== 'pending')) {
          if (slate.is_active) {
            const finish = await db.rpc('finish_march_2027', { p_slate: slate.id })
            if (finish.error) throw finish.error
          }
          // If finishing succeeded but queuing failed, the championship is
          // already inactive when this revision retries. The recap RPC permits
          // this specific slate and deduplicates its request.
          const recap = await db.rpc('queue_march_2027_recap', { p_slate: slate.id, p_production: process.env.VERCEL_ENV === 'production' })
          if (recap.error) throw recap.error
        }
        if (revision) {
          const { error } = await db.rpc('madness_complete_grading', { p_slate: slate.id, p_revision: revision })
          if (error) throw error
        }
      }
      progress = results
    } else if (kind === 'schedule') {
      const pool = await getPoolConfig(db, true),
        today = centralClock(now).date
      // Today and tomorrow: tomorrow's games must be stored before a player
      // whose pick wins this afternoon can pick them tonight.
      const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000)
        .toISOString().slice(0, 10)
      const responses = []
      const dates = new Set([today, tomorrow])
      if (isMarch2027(pool) && (today === '2027-03-26' || today === ELITE_2027_SATURDAY)) dates.add(ELITE_2027_SUNDAY)
      for (const date of dates) {
        if (isMarch2027(pool) && !MARCH_2027_DAYS[date]) continue
        const response = await syncSlateFromEspn(
          db,
          date.replaceAll('-', ''),
          pool.season_year,
          { skipUnchanged: batch },
        )
        contestChanged ||= response.changed === true
        // The countdown ends by itself once every opening-day game is verified,
        // even when some other part of the feed is incomplete.
        if (isMarchCountdown(pool) && date === MARCH_2027_START) await openMarch(db, now, 'system', response)
        if (
          (!response.ok && !response.error?.startsWith('No games found')) ||
          response.partial?.length
        )
          throw new Error(response.error ?? `Schedule feed incomplete for ${date}: ${response.partial?.join(', ')}`)
        responses.push(response)
      }
      progress = responses[0]
    } else if (kind === 'assignment') {
      const assignment = await runAutoAssignNow(db, now)
      if (!assignment.ok) throw new Error('Assignment batch incomplete')
      progress = assignment
    } else if (kind === 'advance') {
      if (centralClock(now).hour >= 3) {
        const response = await advanceSlate(db, now, 'system')
        progress = await response.json()
        if (!response.ok) throw new Error('Advancement deferred')
      }
    } else if (kind === 'reminders') {
      const { data: requirement, error } = await db.rpc(
        'active_pick_requirement',
      )
      if (error) throw error
      const window = requirement?.deadline
        ? reminderWindow(new Date(requirement.deadline), now)
        : null
      if (window) {
        const response = await queueReminders(db, now, window, undefined, batch ? {
          slateId: requirement.slate_id,
          deadline: requirement.deadline,
        } : undefined)
        const outcome = await response.json()
        if (!response.ok) throw new Error('Reminder intent generation failed')
        progress = batch && !outcome.requirementChanged
          ? { ...outcome, slate_id: requirement.slate_id, deadline: requirement.deadline, window }
          : outcome
      }
    } else if (kind === 'campaigns') {
      const { data, error } = await db
        .from('email_campaigns')
        .select('id')
        .eq('status', 'expanding')
        .order('created_at')
        .limit(3)
      if (error) throw error
      for (const campaign of data ?? []) {
        const result = await db.rpc('expand_campaign', {
          p_id: campaign.id,
          p_limit: 200,
        })
        if (result.error) throw result.error
      }
      progress = { campaigns: data?.length ?? 0 }
    } else if (kind === 'delivery') {
      const until = Date.now() + (batch ? BATCH_DELIVERY_WINDOW_MS : 160_000)
      let accepted = 0,
        passes = 0
      do {
        const delivery = await deliverNotifications(db)
        accepted += delivery.accepted
        passes++
        if (delivery.disabled) {
          if (batch) successInterval = 1_800
          break
        }
        if (delivery.accepted === 0) break
      } while (Date.now() < until)
      progress = { accepted, passes }
    } else if (kind === 'integrity') {
      const result = await db.rpc('reconcile_contest')
      if (result.error) throw result.error
      progress = result.data
    } else {
      const cleanup = await db.rpc('delivery_retention')
      if (cleanup.error) throw cleanup.error
      const result = await db.rpc('operation_retention', { p_apply: true })
      if (result.error) throw result.error
      progress = result.data
    }
    // Batch reconciliation only records diagnostics. It does not change
    // public contest data. An unchanged scoreboard keeps its cached copy.
    if (contestChanged || (!batch && (kind === 'grading' || kind === 'schedule' || kind === 'integrity'))) {
      revalidateContest()
      contestChanged = false
    }
    const result = await db.rpc('finish_recurring_operation', {
      p_key: key,
      p_token: token,
      p_interval: successInterval,
      p_progress: progress,
    })
    if (result.error || !result.data)
      throw result.error ?? new Error('Stale job completion rejected')
    // Delayed / server-error incidents for this job have recovered. Human-decision incidents stay open.
    await resolveRecoveredForWorkload(db, kind)
    return { claimed: true, progress }
  } catch (error) {
    await db.rpc('finish_operation', {
      p_key: key,
      p_token: token,
      p_done: false,
      p_error: 'Workload failed; see incident and correlation ID',
    })
    if (contestChanged) revalidateContest()
    throw error
  }
}
