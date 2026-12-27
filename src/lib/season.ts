import 'server-only'
import { unstable_cache } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getDb, getEffectiveNow } from './testMode'
import { getPoolConfig } from './pool'
import { slateDeadline } from './deadline'
import { CONTEST_TAG } from './cacheTags'
import { clientFor, schemaOf, type Schema } from './sharedData'
import { isMarch2027, isMarchCountdown, MARCH_2027_FIRST_TIP, MARCH_2027_START } from './march2027'
import type { Game } from '@/types'

export interface SignupCutoff {
  cutoff: Date
  seasonYear: number
  slateNumber: number
}

// The instant new signups close: the lock time of the season's first slate. Null means there is nothing to anchor to yet (no active
// slate), in which case signups stay open. Missing deadlines fail closed.
//
// "First slate" is scoped by season_year and read off the active slate.
// Deriving it from the earliest kickoff across the whole games table instead
// would let any extra synced slate — a future slate synced early, last season's
// leftovers — silently drag the cutoff somewhere it doesn't belong.
export async function getSignupCutoff(db?: SupabaseClient): Promise<SignupCutoff | null> {
  const supabase = db ?? (await getDb())

  const { data: activeSlate, error: activeError } = await supabase
    .from('slates')
    .select('*')
    .eq('is_active', true)
    .maybeSingle()

  if (activeError) throw activeError
  // Preserve the pre-season path when no pool or active slate exists.
  if (!activeSlate) {
    const pool = await getPoolConfig(supabase)
    if (isMarchCountdown(pool)) return { cutoff: new Date(MARCH_2027_FIRST_TIP), seasonYear: 2027, slateNumber: 1 }
    if (isMarch2027(pool)) return { cutoff: new Date(0), seasonYear: 2027, slateNumber: 1 }
    return null
  }

  const seasonYear: number = activeSlate.season_year
  const pool = await getPoolConfig(supabase, true)
  let query = supabase.from('slates').select('*').eq('season_year', seasonYear)
  if (isMarch2027(pool)) query = query.eq('slate_date', MARCH_2027_START)
  else if (pool.starts_on) query = query.gte('slate_date', pool.starts_on)
  const { data: slates, error: slatesError } = await query
  if (slatesError) throw slatesError
  if (!slates?.length) return null

  // Slate 1 of the season currently being played.
  const firstSlate = slates
    .slice()
    .sort((a: { slate_number: number }, b: { slate_number: number }) => a.slate_number - b.slate_number)[0]
  if (!firstSlate) return null

  // The slate's own cached lock instant, falling back to its first tip.
  const { data: games, error: gamesError } = await supabase
    .from('games')
    .select('tip_time, time_tbd')
    .eq('slate_id', firstSlate.id)
    .order('tip_time', { ascending: true })

  if (gamesError) throw gamesError
  const cutoff = slateDeadline(firstSlate, (games ?? []) as Game[])
  if (!cutoff) throw new Error('Registration deadline is unavailable. Please contact support.')

  return { cutoff, seasonYear, slateNumber: firstSlate.slate_number }
}

// Whether new signups are closed. Respects the sandbox's simulated clock in
// test mode, same as every other deadline check in the app.
export async function haveSignupsClosed(strict = false): Promise<boolean> {
  let anchor: SignupCutoff | null
  try {
    anchor = await getSignupCutoff()
  } catch (error) {
    if (strict) throw error
    // Public/pre-rendered pages close registration on missing data. Mutations
    // use strict mode and report the failure rather than accepting an entry.
    return true
  }
  if (!anchor) return false

  const now = await getEffectiveNow()
  return now >= anchor.cutoff
}

// The cutoff instant only moves when the schedule does, so pages read it from
// the shared cache (invalidated with the rest of the contest data). The clock
// comparison still happens on every request, so the pool closes on time.
// Signing up itself goes through haveSignupsClosed(true), which reads live.
const cachedCutoff = unstable_cache(
  async (schema: Schema) => {
    const anchor = await getSignupCutoff(clientFor(schema))
    return anchor && { ...anchor, cutoff: anchor.cutoff.toISOString() }
  },
  ['signup-cutoff-v1'],
  { tags: [CONTEST_TAG], revalidate: 60 }
)

export async function haveSignupsClosedCached(): Promise<boolean> {
  let cutoff: Date | null
  try {
    const anchor = await cachedCutoff(schemaOf(await getDb()))
    cutoff = anchor ? new Date(anchor.cutoff) : null
  } catch {
    // Same as haveSignupsClosed(): missing data closes registration.
    return true
  }
  if (!cutoff) return false
  return (await getEffectiveNow()) >= cutoff
}
