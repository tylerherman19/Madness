import { NextResponse } from 'next/server'
import { formatCentralTime, slateDeadline } from './deadline'
import { getPoolConfig } from './pool'
import { buildPickPeriods, sharedRoundPickQuota } from './competition'
import { loadAll, loadGamesForSlates } from './seasonData'
import type { Game, Slate } from '@/types'
import { serverError } from './alerts'
import { reminderWindow } from './operationPolicy'
const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000
export async function queueReminders(
  db: import('@supabase/supabase-js').SupabaseClient,
  now: Date,
  window?: string,
  getNow: () => Promise<Date> = async () => new Date(),
  expected?: { slateId: string; deadline: string },
) {
  try {
    const { data: slate, error } = await db.from('slates').select('*').eq('is_active', true).maybeSingle<Slate>()
    if (error) throw error
    if (!slate) return NextResponse.json({ ok: true, queued: 0, ...(expected && { requirementChanged: true }), message: 'No active day' })
    // In batch mode the database owns the requirement. Recheck it here so a
    // stale request never marks a different slate or reminder window complete.
    let deadline: Date | null
    let periodIds = [slate.id]
    let quota = 1
    if (expected) {
      const { data: current, error: requirementError } = await db.rpc('active_pick_requirement')
      if (requirementError) throw requirementError
      if (!current?.deadline || current.slate_id !== slate.id || current.slate_id !== expected.slateId ||
          Date.parse(current.deadline) !== Date.parse(expected.deadline)) {
        return NextResponse.json({ ok: true, queued: 0, requirementChanged: true })
      }
      deadline = new Date(current.deadline)
      if (reminderWindow(deadline, await getNow()) !== window) {
        return NextResponse.json({ ok: true, queued: 0, requirementChanged: true })
      }
      if (!Array.isArray(current.period_ids) || !current.period_ids.length || !current.quota) {
        throw new Error('Invalid reminder pick requirement')
      }
      periodIds = current.period_ids
      quota = current.quota
    } else {
      const { data: games, error: gamesError } = await db.from('games').select('*').eq('slate_id', slate.id)
      if (gamesError) throw gamesError
      deadline = slateDeadline(slate, (games ?? []) as Game[])
    }
    if (!deadline || deadline <= now || deadline.getTime() - now.getTime() > REMINDER_WINDOW_MS) {
      return NextResponse.json({ ok: true, queued: 0, message: 'Outside the pre-deadline reminder window' })
    }
    if (!expected) {
      const pool = await getPoolConfig(db, true)
      const { data: slates, error: slatesError } = await db.from('slates').select('*').eq('season_year', slate.season_year)
      if (slatesError) throw slatesError
      const contestSlates = (slates ?? []).filter(day => !pool.starts_on || day.slate_date >= pool.starts_on)
      const allGames = await loadGamesForSlates(db, contestSlates.map(row => row.id))
      const periods = buildPickPeriods(pool.competition_mode, contestSlates, allGames)
      const period = periods.find(row => row.id === slate.id)
      const sharedQuota = sharedRoundPickQuota(pool.competition_mode, pool.pick_frequency, period?.round ?? null)
      if (sharedQuota) {
        periodIds = periods.filter(row => row.round === period?.round).map(row => row.id)
        quota = sharedQuota
      }
    }
    const players = await loadAll<{ id: string; email: string; status: string; full_name: string }>(db, 'players', 'id, email, status, full_name')
    let queued = 0
    // One RPC per 200 entries; Postgres checks eligibility and deadline at insert time.
    // Durable, idempotent events replace a 0.6-second-per-recipient send loop.
    for (let offset = 0; offset < players.length; offset += 200) {
      const current = await getNow()
      if (expected && reminderWindow(deadline, current) !== window) {
        return NextResponse.json({ ok: true, queued, requirementChanged: true })
      }
      if (current >= deadline) break
      const { data, error: queueError } = await db.rpc('queue_pick_reminders', {
        p_slate_id: slate.id, p_player_ids: players.slice(offset, offset + 200).map(player => player.id),
        p_period_ids: periodIds, p_quota: quota,
        p_deadline: deadline.toISOString(), p_deadline_label: formatCentralTime(deadline),
        ...(window ? { p_window: window } : {}),
      })
      if (queueError) throw queueError
      queued += Number(data ?? 0)
    }
    return NextResponse.json({ ok: true, queued, reminded: 0, suppressed: true, message: 'Reminder events recorded. Email delivery is disabled.' })
  } catch (error) { return serverError('api/cron/reminders', error) }
}
