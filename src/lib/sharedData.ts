import 'server-only'
import { unstable_cache } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Game } from '@/types'
import { allRows } from './db'
import { isDeliverable } from './email'
import { publicPlayerLabels } from './playerLabels'
import { loadPicksForSlates } from './seasonData'
import { readPoolConfig } from './pool'
import type { PoolConfig } from './competition'
import { supabase, sandboxSupabase } from './supabase'
import { CONTEST_TAG } from './cacheTags'
import { getTeamConferences } from './teams'
import { TEAM_DIRECTORY_URL, parseTeamDirectory, type TeamBrandDirectory } from './teamBrand'
import { demoMode } from './demo/mode'
import { demoVersion } from './demo/time'

// Reads that are the same for every visitor, cached on the server and shared.
//
// Cached functions cannot look at the request, so they take the database by
// name. Test mode never reaches the cache at all: it runs on Next.js Draft
// Mode, and Next bypasses these caches for draft-mode requests. The schema is
// part of every cache key anyway, so sandbox rows could never be served to
// production even if that changed.

// The demo's name carries its version, so a game that ends there leaves no
// shared copy behind (it has nothing else to clear them with).
export type Schema = 'public' | 'sandbox' | `demo@${string}`

export function schemaOf(db: SupabaseClient): Schema {
  if (demoMode()) return `demo@${demoVersion()}`
  return db === sandboxSupabase ? 'sandbox' : 'public'
}

export function clientFor(schema: Schema): SupabaseClient {
  return schema === 'sandbox' ? sandboxSupabase : supabase
}

// ESPN's team directory is a 1.5 MB response, close to the data cache's 2 MB
// per-item limit. Only the trimmed directory (~70 KB) is cached. A failed or
// empty response throws so it is never cached; once a good copy exists, a
// failed daily refresh keeps serving it.
const loadTeamDirectory = unstable_cache(
  async (): Promise<TeamBrandDirectory> => {
    const response = await fetch(TEAM_DIRECTORY_URL, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`ESPN team directory returned ${response.status}`)
    const directory = parseTeamDirectory(await response.json())
    if (Object.keys(directory).length === 0) throw new Error('ESPN team directory was empty')
    return directory
  },
  ['espn-team-directory-v1'],
  { revalidate: 86_400 }
)

// Names, logos and colors for every team ESPN knows. Empty when ESPN is
// unreachable and nothing is cached yet: every team then shows its
// abbreviation on its own color.
export async function getTeamBrandDirectory(): Promise<TeamBrandDirectory> {
  if (demoMode()) return (await import('./demo/script')).DEMO_DIRECTORY
  try {
    return await loadTeamDirectory()
  } catch {
    return {}
  }
}

const loadConferences = unstable_cache(
  async (schema: Schema) => getTeamConferences(clientFor(schema)),
  ['team-conferences-v1'],
  { tags: [CONTEST_TAG], revalidate: 3600 }
)

// Conference per team, for grouping regular-season games. Display only.
export async function getCachedTeamConferences(db: SupabaseClient): Promise<Record<string, string>> {
  try {
    return await loadConferences(schemaOf(db))
  } catch {
    return {}
  }
}

export interface FeedSlate { id: string; slate_number: number; slate_date: string; season_year: number; locks_at: string | null; is_active: boolean }
export interface FeedContest { slate: FeedSlate | null; pool: PoolConfig }

export async function readFeedContest(db: SupabaseClient): Promise<FeedContest> {
  const [slate, pool] = await Promise.all([
    db.from('slates').select('id, slate_number, slate_date, season_year, locks_at, is_active').eq('is_active', true).maybeSingle(),
    readPoolConfig(db),
  ])
  if (slate.error) throw slate.error
  return { slate: slate.data as FeedSlate | null, pool }
}

// The active day and the pool's settings, for the live feeds. Every change to
// either goes through the app and discards the copy (CONTEST_TAG).
export const getFeedContest = unstable_cache(
  async () => readFeedContest(supabase),
  ['feed-contest-v1'],
  { tags: [CONTEST_TAG], revalidate: 60 }
)

export interface FeedPlayer { id: string; full_name: string; status: string; elimination_slate: number | null }
export interface FeedPick { player_id: string; team: string; auto_assigned: boolean | null }
export interface LockedDay { players: FeedPlayer[]; picks: FeedPick[]; games: Game[] }

// Real entries only, under their public names. No email leaves this function.
export async function readFeedPlayers(db: SupabaseClient): Promise<FeedPlayer[]> {
  const { data, error } = await allRows(db.from('players').select('id, full_name, email, status, elimination_slate').order('full_name'))
  if (error) throw error
  const real = ((data ?? []) as (FeedPlayer & { email: string | null })[]).filter((player) => player.email && isDeliverable(player.email))
  const labels = publicPlayerLabels(real)
  return real.map(({ id, full_name, status, elimination_slate }) => ({ id, full_name: labels.get(id) ?? full_name, status, elimination_slate }))
}

// A locked day's entries, picks and games, for the two live feeds. They are
// rebuilt all through the games while these rows hardly change, and reading
// them each time would use most of the database's monthly transfer allowance.
// Results, grading, automatic picks and an organizer's changes discard the copy
// (CONTEST_TAG).
const loadLockedDay = unstable_cache(
  async (slateId: string): Promise<LockedDay> => {
    const [players, picks, games] = await Promise.all([
      readFeedPlayers(supabase),
      loadPicksForSlates<FeedPick>(supabase, [slateId], 'player_id, team, auto_assigned'),
      supabase.from('games').select('*').eq('slate_id', slateId),
    ])
    if (games.error) throw games.error
    return { players, picks, games: (games.data ?? []) as Game[] }
  },
  ['contest-locked-day-v1'],
  { tags: [CONTEST_TAG], revalidate: 120 }
)

// Null until the day's stored lock has passed: before that, picks are secret
// and must never enter a shared copy.
export async function getLockedDay(slate: { id: string; locks_at?: string | null }, now: Date): Promise<LockedDay | null> {
  const lock = slate.locks_at ? Date.parse(slate.locks_at) : NaN
  return now.getTime() >= lock ? loadLockedDay(slate.id) : null
}
