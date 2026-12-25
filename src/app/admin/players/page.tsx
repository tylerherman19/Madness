import { allRows } from '@/lib/db'
import { redirect } from 'next/navigation'
import { getAdminSession } from '@/lib/session'
import { getDb } from '@/lib/testMode'
import PlayersManager from './PlayersManager'
import type { Player } from '@/types'
import type { SavedHalf } from '@/lib/elitePair'
import { loadAll } from '@/lib/seasonData'
import { getPoolConfig } from '@/lib/pool'
import { currentPickDays, elite2027Window } from '@/lib/march2027'
import { weekdayLong } from '@/lib/poolTheme'

export const metadata = { title: 'Manage Players', description: 'Pick and Pray administration: manage players.' }

export default async function PlayersPage() {
  const isAdmin = await getAdminSession()
  if (!isAdmin) redirect('/admin/login')
  const supabase = await getDb()

  const { data: players } = await allRows(supabase
    .from('players')
    .select('id, full_name, email, phone, venmo_handle, paid, status, elimination_slate, elimination_reason')
    .order('status')
    .order('full_name'))

  const [{ data: slates }, pool] = await Promise.all([
    supabase.from('slates').select('id, slate_number, slate_date, is_active').order('slate_date'),
    getPoolConfig(supabase),
  ])
  const activeSlate = (slates ?? []).find((slate) => slate.is_active) ?? null
  // On Elite Eight weekend an entry's two picks can be on either day.
  const pickDays = currentPickDays(pool, activeSlate, slates ?? [])
  const elitePair = !!activeSlate && !!elite2027Window(pool, activeSlate.slate_date, slates ?? [])
  const dayOf = Object.fromEntries((slates ?? []).map((slate) => [slate.id, weekdayLong(slate.slate_date)]))

  const { data: picksData } = activeSlate
    ? await allRows(supabase.from('picks').select('id,player_id,team,updated_at').in('slate_id', pickDays))
    : { data: [] }

  const { data: dayGames } = activeSlate
    ? await supabase.from('games').select('slate_id, home_team, away_team').in('slate_id', pickDays).order('tip_time')
    : { data: [] }

  const allPicks = await loadAll<{ player_id: string; team: string }>(supabase, 'picks', 'player_id, team')
  const weeksSurvived: Record<string, number> = {}
  const usedTeams: Record<string, string[]> = {}
  for (const p of allPicks || []) {
    weeksSurvived[p.player_id] = (weeksSurvived[p.player_id] || 0) + 1
    ;(usedTeams[p.player_id] ??= []).push(p.team)
  }
  const currentPicks: Record<string, SavedHalf[]> = {}
  for (const p of (picksData || []) as { id: string; player_id: string; team: string; updated_at: string }[]) {
    ;(currentPicks[p.player_id] ??= []).push({ id: p.id, team: p.team, updatedAt: p.updated_at })
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 space-y-6">
      <h1 className="font-display text-4xl" style={{ color: 'var(--ink)' }}>MANAGE PLAYERS</h1>
      <PlayersManager
        players={(players || []) as Player[]}
        activeWeekId={activeSlate?.id || null}
        activeWeekNumber={activeSlate?.slate_number || null}
        activeDate={activeSlate?.slate_date ?? null}
        dayGames={(dayGames ?? []).map((g) => ({ slateId: g.slate_id, home_team: g.home_team, away_team: g.away_team, ...(elitePair && { day: dayOf[g.slate_id] }) }))}
        elitePair={elitePair}
        usedTeams={usedTeams}
        currentPicks={currentPicks}
        weeksSurvived={weeksSurvived}
      />
    </div>
  )
}
