import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { invalidateContestData, revalidateModeChange } from '@/lib/revalidateContest'
import { findOpenDay } from '@/lib/jumpToCurrentDay'
import { getDb, getEffectiveNow } from '@/lib/testMode'
import { adminSessionId } from '@/lib/session'
import { requireAdmin, isUuid } from '@/lib/api'
import { logAudit } from '@/lib/audit'
import { getPoolConfig, readPoolConfig, updatePoolConfig, type PoolConfigPatch } from '@/lib/pool'
import { isMarch2027, isMarchCountdown, MARCH_2027_START } from '@/lib/march2027'
import { serverError } from '@/lib/alerts'
import {
  COMPETITION_MODES,
  POOL_STATUSES,
  MODE_LABEL,
  type CompetitionMode,
  type PoolConfig,
  type PoolStatus,
} from '@/lib/competition'

const PICK_FREQUENCIES = ['every-game-day', 'tournament-round']
const DEADLINE_RULES = ['first-tip']
const REUSE_RULES = ['once-per-pool']
const AUTO_PICK = ['latest-game', 'highest-seed', 'eliminate', 'none']
const TIEBREAKERS = ['seed-total', 'most-survived', 'none']

// Read one enum field off the request body, rejecting anything not in the
// allowed set rather than trusting the client's string into a checked column.
function pickEnum<T extends string>(
  body: Record<string, unknown>,
  key: string,
  allowed: readonly string[]
): T | undefined | null {
  if (!(key in body)) return undefined
  const value = body[key]
  if (typeof value !== 'string' || !allowed.includes(value)) return null
  return value as T
}

// Moving to or from the 2027 tournament opens a separate contest in one
// database transaction (migration 051), so it never goes through the settings patch.
async function switchMode(
  db: Awaited<ReturnType<typeof getDb>>,
  current: PoolConfig,
  mode: CompetitionMode,
  confirmation: unknown,
) {
  // Back in the regular season the pool needs a day whose picks are still open.
  // It is found first, while no stored day can become active by itself.
  let openDay: string | null = null
  if (mode === 'regular-season') {
    if (!isMarchCountdown(current)) {
      return NextResponse.json({ error: 'The tournament has already opened, so it cannot go back to the regular season.' }, { status: 409 })
    }
    const found = await findOpenDay(db, await getEffectiveNow(), 2027)
    if (!('target' in found)) return NextResponse.json({ error: `${found.error} The mode was not changed.` }, { status: 409 })
    openDay = found.target.id
  }
  const { data, error } = await db.rpc('switch_madness_mode', {
    p_expected_pool_id: current.id,
    p_mode: mode,
    p_archive: confirmation === 'START FRESH',
    p_open_day: openDay,
    p_admin_session: await adminSessionId(),
  })
  if (error?.code === 'P0001') return NextResponse.json({ error: error.message }, { status: 409 })
  if (error?.code === 'PGRST202') {
    return NextResponse.json({ error: 'The database needs update 051 before the mode can be switched. Nothing was changed.' }, { status: 409 })
  }
  if (error) return serverError('api/admin/pool-config', error, 'Could not switch the mode. Nothing was changed.')
  if (!data.ok) {
    return NextResponse.json({
      code: 'archive-required',
      error: `This contest already has ${data.entries} ${data.entries === 1 ? 'entry' : 'entries'} and ${data.picks} ${data.picks === 1 ? 'pick' : 'picks'}. Switching archives them, and everyone registers again for March.`,
    }, { status: 409 })
  }
  revalidateModeChange()
  return NextResponse.json({ ok: true, pool: await readPoolConfig(db), mode_changed: true })
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  try {
    const body = (await req.json()) as Record<string, unknown>
    const supabase = await getDb()

    const current = await getPoolConfig(supabase)
    const poolId = typeof body.pool_id === 'string' && isUuid(body.pool_id) ? body.pool_id : current.id
    if (poolId !== current.id) return NextResponse.json({ error: 'The active contest changed. Refresh and try again.' }, { status: 409 })
    if (!poolId) {
      return NextResponse.json(
        {
          error:
            'No pool row to configure. Apply supabase/migrations/017_pool_configuration.sql, then reload.',
        },
        { status: 409 }
      )
    }

    const patch: PoolConfigPatch = {}

    if (typeof body.name === 'string') {
      const name = body.name.trim()
      if (!name || name.length > 80) {
        return NextResponse.json({ error: 'Pool name must be 1–80 characters' }, { status: 400 })
      }
      patch.name = name
    }

    if (body.season_year !== undefined) {
      const year = Number(body.season_year)
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        return NextResponse.json({ error: 'Season must be a four-digit year' }, { status: 400 })
      }
      patch.season_year = year
    }

    if (body.starts_on !== undefined) {
      const raw = body.starts_on
      if (raw === null || raw === '') {
        patch.starts_on = null
      } else if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        patch.starts_on = raw
      } else {
        return NextResponse.json({ error: 'Start date must be YYYY-MM-DD' }, { status: 400 })
      }
    }

    const enums: [keyof PoolConfigPatch, string, readonly string[]][] = [
      ['competition_mode', 'competition_mode', COMPETITION_MODES],
      ['status', 'status', POOL_STATUSES],
      ['pick_frequency', 'pick_frequency', PICK_FREQUENCIES],
      ['pick_deadline_rule', 'pick_deadline_rule', DEADLINE_RULES],
      ['team_reuse_rule', 'team_reuse_rule', REUSE_RULES],
      ['auto_pick_behavior', 'auto_pick_behavior', AUTO_PICK],
      ['tiebreaker', 'tiebreaker', TIEBREAKERS],
    ]
    for (const [field, key, allowed] of enums) {
      const value = pickEnum(body, key, allowed)
      if (value === null) {
        return NextResponse.json({ error: `Invalid ${key}` }, { status: 400 })
      }
      if (value !== undefined) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ;(patch as any)[field] = value
      }
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }

    const next = { ...current, ...patch }
    if (next.competition_mode !== current.competition_mode && current.season_year === 2027) {
      if (Object.keys(patch).length > 1) return NextResponse.json({ error: 'Switch the mode on its own, then change other settings.' }, { status: 400 })
      return await switchMode(supabase, current, next.competition_mode, body.confirmation)
    }
    if (isMarch2027(current) && next.status !== current.status && (current.status === 'upcoming' || next.status === 'upcoming')) {
      return NextResponse.json({ error: 'The countdown ends by itself when the March 18 games are confirmed. Its status cannot be changed by hand.' }, { status: 409 })
    }
    if (isMarch2027(next) && (!isMarch2027(current) || next.starts_on !== MARCH_2027_START ||
      next.pick_frequency !== 'every-game-day' || next.auto_pick_behavior !== 'highest-seed' || next.tiebreaker !== 'seed-total')) {
      return NextResponse.json({ error: 'The 2027 tournament starts March 18 with the published rules. To open it, use Archive and start March Madness.' }, { status: 409 })
    }
    if (next.pick_frequency === 'tournament-round' && next.competition_mode !== 'march-madness') {
      return NextResponse.json({ error: 'Round quotas require tournament mode' }, { status: 400 })
    }
    if (next.auto_pick_behavior === 'highest-seed' && next.competition_mode !== 'march-madness') {
      return NextResponse.json({ error: 'Seed assignment requires tournament mode' }, { status: 400 })
    }
    const ruleKeys = ['competition_mode', 'season_year', 'pick_frequency', 'pick_deadline_rule', 'team_reuse_rule', 'auto_pick_behavior', 'tiebreaker', 'starts_on'] as const
    if (ruleKeys.some(key => key in patch && patch[key] !== current[key])) {
      const { count, error } = await supabase.from('picks').select('id', { count: 'exact', head: true })
      if (error) throw error
      if (count) return NextResponse.json({ error: 'Rules are frozen for this contest after its first pick. To open March with fresh entries and unused teams, use Archive and start March Madness below.' }, { status: 409 })
    }

    const result = await updatePoolConfig(supabase, poolId, patch)
    if ('error' in result) {
      return serverError('api/admin/pool-config', result.error, result.error)
    }

    // A mode change is the one edit worth calling out in the trail: it
    // reorganises how every existing pick and elimination is presented.
    const modeChanged =
      patch.competition_mode !== undefined && patch.competition_mode !== current.competition_mode
    await logAudit(supabase, {
      event_type: 'pool-config-updated',
      actor: 'admin',
      message: modeChanged
        ? `Admin switched competition format from ${MODE_LABEL[current.competition_mode as CompetitionMode]} to ${MODE_LABEL[patch.competition_mode as CompetitionMode]}`
        : `Admin updated pool configuration (${Object.keys(patch).join(', ')})`,
      details: { pool_id: poolId, changed: patch, previous: current },
    })

    // The mode reaches the cached marketing-side pages, so bust them all,
    // along with the cached season data.
    invalidateContestData()
    for (const path of ['/', '/grid', '/schedule', '/sweat', '/pick', '/login']) {
      revalidatePath(path)
    }

    return NextResponse.json({ ok: true, pool: result.pool, mode_changed: modeChanged })
  } catch (err) {
    return serverError('api/admin/pool-config', err)
  }
}

// Reading the config back is useful for the admin form's optimistic refresh.
export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized
  const pool = await getPoolConfig()
  return NextResponse.json({ pool } satisfies { pool: Awaited<ReturnType<typeof getPoolConfig>> })
}

export type PoolStatusExport = PoolStatus
