import 'server-only'
import { unstable_cache } from 'next/cache'
import { CONTEST_TAG } from './cacheTags'
import { supabase, sandboxSupabase } from './supabase'
import { getEffectiveNow, isTestMode } from './testMode'
import type { ContestUpdate } from './contestUpdatePolicy'

async function readUpdate(sandbox: boolean, now: Date): Promise<ContestUpdate> {
  const db = sandbox ? sandboxSupabase : supabase
  const { data, error } = await db.rpc('contest_update_signal', { p_now: now.toISOString() })
    .abortSignal(AbortSignal.timeout(3_000))
  if (error || !data) throw error ?? new Error('Contest update unavailable')
  return data as ContestUpdate
}

const cachedPublicUpdate = unstable_cache(
  (async () => readUpdate(false, new Date())).bind(null),
  ['contest-update-v1'],
  { revalidate: 20, tags: [CONTEST_TAG] },
)

export async function getContestUpdate(sandbox: boolean) {
  try {
    return sandbox ? await readUpdate(true, await getEffectiveNow()) : await cachedPublicUpdate()
  } catch {
    // Older databases can serve pages before the update RPC is installed.
    return null
  }
}

export async function getContestRefreshProps(view: 'board' | 'pick') {
  const sandbox = await isTestMode()
  const update = await getContestUpdate(sandbox)
  return { sandbox, view, initial: update }
}
