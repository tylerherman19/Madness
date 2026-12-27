import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { resolveByPrefix } from './incidents'
import { revalidateModeChange } from './revalidateContest'

// The morning of March 18, Central: if the countdown is still on, someone has to look.
const LATE = Date.parse('2027-03-18T11:00:00.000Z')
const INCIDENT = 'march-opening:2027-03-18'

// Ends the countdown and opens picks for March 18, but only when the database
// finds all 16 games verified (migration 051). Other games in the feed do not matter.
export async function openMarch(
  db: SupabaseClient,
  now: Date,
  actor: 'system' | 'admin',
  sync: { slateId?: string; reviewGames?: string[] },
): Promise<boolean> {
  if (sync.slateId && !sync.reviewGames?.length) {
    const { data, error } = await db.rpc('open_march_2027', { p_slate: sync.slateId, p_actor: actor })
    if (error) throw error
    if (data) {
      revalidateModeChange()
      // Picks are open; a note that cannot be closed must not report that as a failure.
      await resolveByPrefix(db, 'march-opening:', 'March Madness opened').catch(() => 0)
      return true
    }
  }
  if (now.getTime() >= LATE) {
    await db.rpc('record_incident', {
      p_key: INCIDENT,
      p_impact: 'March Madness has not opened: the March 18 games are not all confirmed.',
      p_correlation: randomUUID(),
      p_detail: JSON.stringify({ stored: Boolean(sync.slateId), held_games: sync.reviewGames?.length ?? 0 }),
    })
  }
  return false
}
