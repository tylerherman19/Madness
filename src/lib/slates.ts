import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { logAudit } from './audit'

// Slate bookkeeping shared by the ESPN sync and the manual schedule form.
// Both create days on demand and both have to leave the season's numbering
// in calendar order afterwards.

// Find the slate for a Central calendar date, creating it if needed.
// A new slate only becomes active when nothing else is — building tomorrow
// must never switch today out from under the pool.
export async function getOrCreateSlate(
  db: SupabaseClient,
  slateDate: string,
  seasonYear: number
): Promise<{ id: string } | { error: string }> {
  const { data: existing } = await db
    .from('slates')
    .select('id')
    .eq('slate_date', slateDate)
    .eq('season_year', seasonYear)
    .maybeSingle()

  if (existing) return { id: existing.id }

  const { data: currentActive } = await db
    .from('slates')
    .select('id')
    .eq('is_active', true)
    .maybeSingle()

  const { data: created, error } = await db
    .from('slates')
    // Provisional number; renumberSlates puts the season back in date order.
    .insert({
      slate_number: 0,
      slate_date: slateDate,
      season_year: seasonYear,
      is_active: !currentActive,
    })
    .select('id')
    .single()

  if (error?.code === '23505') {
    // Another request created the same day between our read and insert —
    // (slate_date, season_year) is unique, so use the row that won. If the
    // clash was on the one-active index instead, retry as an inactive day.
    const { data: winner } = await db
      .from('slates')
      .select('id')
      .eq('slate_date', slateDate)
      .eq('season_year', seasonYear)
      .maybeSingle()
    if (winner) return { id: winner.id }
    const { data: inactive, error: retryError } = await db
      .from('slates')
      .insert({ slate_number: 0, slate_date: slateDate, season_year: seasonYear, is_active: false })
      .select('id')
      .single()
    if (inactive) return { id: inactive.id }
    return { error: `Failed to create slate ${slateDate}: ${retryError?.message}` }
  }

  if (error || !created) {
    return { error: `Failed to create slate ${slateDate}: ${error?.message}` }
  }
  return { id: created.id }
}

// `slate_number` is the human-facing "Day N" label, so it has to follow the
// calendar rather than insertion order — an admin who backfills last Tuesday
// after syncing today must not end up with Day 2 before Day 1. Cheap enough
// to redo wholesale: a season is a few hundred rows at most, and only the
// rows whose number actually moved are written.
export async function renumberSlates(
  db: SupabaseClient,
  seasonYear: number
): Promise<void> {
  const { data: slates, error: readError } = await db
    .from('slates')
    .select('id, slate_number, slate_date')
    .eq('season_year', seasonYear)
    .order('slate_date', { ascending: true })

  if (readError) throw readError
  if (!slates) return

  for (let i = 0; i < slates.length; i++) {
    const want = i + 1
    if (slates[i].slate_number === want) continue
    const { error } = await db.from('slates').update({ slate_number: want }).eq('id', slates[i].id)
    if (error) throw error
  }
}

// Cache the day's first tip on the slate so the pick page and the crons don't
// each re-derive it from the games.
export async function refreshLockTime(db: SupabaseClient, slateId: string): Promise<boolean> {
  // Announced tips only — a placeholder time would lock the slate at 11pm
  // the previous night. Null when nothing on the day has a time yet.
  const { data, error: gameError } = await db
    .from('games')
    .select('tip_time')
    .eq('slate_id', slateId)
    .eq('time_tbd', false)
    .order('tip_time', { ascending: true })
    .limit(1)

  if (gameError) throw gameError
  const { data: slate, error: slateError } = await db.from('slates').select('locks_at, is_active').eq('id', slateId).single()
  if (slateError) throw slateError
  const tip = data?.[0]?.tip_time ?? null
  const previous = slate?.locks_at
  const locksAt = previous && (!tip || new Date(previous) <= new Date(tip)) ? previous : tip
  if (previous === locksAt) return false
  const { error } = await db.from('slates').update({ locks_at: locksAt }).eq('id', slateId)
  if (error) throw error
  // REL-04: the lock stays at or before the first tip, so it can only move
  // earlier. Record that loudly for the organizer; the pick form also tells
  // players who saw the old time. Best-effort: never blocks the sync.
  if (previous && locksAt && new Date(locksAt).getTime() < new Date(previous).getTime()) {
    const detail = { slate_id: slateId, from: previous, to: locksAt }
    await logAudit(db, { event_type: 'lock-moved-earlier', actor: 'system', message: `Lock moved earlier: ${previous} -> ${locksAt}`, details: detail })
    // Only a change players can act on is an incident: the active day, a lock
    // within two days, or a day someone has already picked. Far-off days firm
    // up their tip times routinely; the audit row is enough for those.
    const soon = new Date(locksAt).getTime() - Date.now() < 48 * 3600 * 1000
    const picked = slate?.is_active || soon ? true : ((await db.from('picks').select('id', { count: 'exact', head: true }).eq('slate_id', slateId)).count ?? 0) > 0
    if (slate?.is_active || soon || picked) await db.rpc('record_incident', { p_key: `lock-moved-earlier:${slateId}`, p_impact: 'A game was scheduled earlier, so this day now locks earlier than first published. Tell players.', p_correlation: randomUUID(), p_detail: JSON.stringify(detail) }).then(() => {}, () => {})
  }
  return true
}
