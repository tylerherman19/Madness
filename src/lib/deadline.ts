import type { Game } from '@/types'

// Only the lock instant is read, so callers can pass a narrow select without
// casting a partial row to the full Slate type.
export type SlateLock = { locks_at?: string | null } | null

const CHICAGO_TZ = 'America/Chicago'

// Parse a tip time, returning null rather than an Invalid Date. Guards
// against a caller that selected a narrower column set and left tip_time out:
// an Invalid Date is truthy but compares false against every other date,
// which silently reads as "the deadline never passes".
function tipOf(game: Game): Date | null {
  const d = new Date(game?.tip_time)
  return isNaN(d.getTime()) ? null : d
}

// The whole slate locks at once, on the day's first tip. This is the single
// rule that replaced the NFL pool's per-game/Sunday-noon split: with games
// every day, a per-game deadline would let someone watch the early window
// before committing, and there is no weekly anchor to fall back on.
// Games whose tip time ESPN hasn't announced are skipped: their stored
// timestamp is a midnight-Eastern placeholder, and treating it as a tip would
// lock the slate at 11pm the night before. A slate where nothing is announced
// yet has no deadline — picks stay open until real times land, which the
// daily re-sync picks up.
export function getSlateDeadline(games: Game[]): Date | null {
  let earliest: Date | null = null
  for (const g of games) {
    if (g.time_tbd) continue
    const tip = tipOf(g)
    if (!tip) continue
    if (!earliest || tip < earliest) earliest = tip
  }
  return earliest
}

// An earlier published lock remains binding; refreshed games may close the
// window earlier, but never silently extend it. Unknown schedules cannot open picks.
export function slateDeadline(slate: SlateLock, games: Game[]): Date | null {
  const stored = slate?.locks_at ? new Date(slate.locks_at) : null
  const derived = getSlateDeadline(games)
  const validStored = stored && !isNaN(stored.getTime()) ? stored : null
  if (!validStored) return derived
  if (!derived) return validStored
  return derived < validStored ? derived : validStored
}

export function isSlateLocked(slate: SlateLock, games: Game[], now: Date): boolean {
  const deadline = slateDeadline(slate, games)
  if (!deadline) return true
  return now >= deadline
}

// Picks become public exactly when they lock — there is nothing left to give
// away once nobody can change their pick.
export function isPickRevealed(slate: SlateLock, games: Game[], now: Date): boolean {
  const deadline = slateDeadline(slate, games)
  return deadline !== null && now >= deadline
}

// The game a team plays on this slate, if any.
export function gameForTeam(team: string, games: Game[]): Game | undefined {
  return games.find((g) => g.home_team === team || g.away_team === team)
}

// What the public spreadsheet shows for one entry's day. Stricter than the
// site: a team is named only once its own game is over, so a pick that is
// locked but still being played reads "Hidden", as it does before the lock.
export function downloadPickText(teams: string[], slate: SlateLock, games: Game[], now: Date): string {
  if (!teams.length) return ''
  const revealed = isPickRevealed(slate, games, now)
  const shown = teams.map((team) => {
    const game = gameForTeam(team, games)
    return revealed && game && game.result !== 'pending' ? team : 'Hidden'
  })
  return shown.every((text) => text === 'Hidden') ? 'Hidden' : shown.join(' / ')
}

// Early access to the next day requires a final win, not merely a game that
// has tipped or a player row that has not yet been graded as eliminated.
export function didPickWin(pick: { slate_id: string; team: string; loss_excused?: boolean }, games: Game[]): boolean {
  if (pick.loss_excused) return true
  const game = games.find((g) =>
    g.slate_id === pick.slate_id && (g.home_team === pick.team || g.away_team === pick.team)
  )
  if (!game) return false
  return game.result === (game.home_team === pick.team ? 'home_win' : 'away_win')
}

// Tournament seed only. Outside the tournament ESPN's curatedRank is the AP
// poll rank, which is stored on the game for display but must never reach a
// pick's `seed` — the endgame tiebreak sums seeds, and counting a #20 AP
// ranking as a 20-seed would wreck it.
export function seedForTeam(team: string, games: Game[]): number | null {
  const game = gameForTeam(team, games)
  if (!game || !game.round_label) return null
  if (game.home_team === team) return game.home_seed
  if (game.away_team === team) return game.away_seed
  return null
}

// Auto-assign fallback, in the spirit of the NFL pool's "SNF away team, then
// MNF away team, then you're out": walk the slate from the last tip backwards
// and take the first team the player hasn't already used, away side first.
// Callers provide the frozen lock-time schedule. A delayed worker makes the
// same choice even after tip or final; game outcomes are never consulted.
//
// Returns null only when every team on the slate is already spent, which is
// the one case that eliminates rather than assigns.
export function autoAssignTeam(games: Game[], usedTeams: string[]): string | null {
  const used = new Set(usedTeams)
  const byLatest = games
    .filter((g) => !g.time_tbd && tipOf(g) !== null)
    .slice()
    .sort((a, b) => new Date(b.tip_time).getTime() - new Date(a.tip_time).getTime() || a.id.localeCompare(b.id))

  for (const game of byLatest) {
    if (!used.has(game.away_team)) return game.away_team
    if (!used.has(game.home_team)) return game.home_team
  }
  return null
}

type SeedCandidate = {
  team: string
  seed: number
  apRank: number
}

// Tournament auto-pick. "Highest seed" means the strongest line in the
// bracket: No. 1 before No. 2, and so on. Once a player has used a seed value
// anywhere in the tournament, move to the next available seed value. AP rank
// breaks a tie between teams on the same line; an unranked team sorts last.
//
// If a late-round slate contains only seed values the player has already
// used, fall back to the best unused team still playing rather than eliminate
// the player for a bracket shape they cannot control.
//
// `apRanks` null means the ranking snapshot is unavailable. Then a choice
// that needs it — two or more teams on the best line — is not guessed:
// the result is `{ team: null, needsRankings: true }` and the caller defers.
export function highestSeedChoice(
  games: Game[],
  usedTeams: string[],
  usedSeeds: number[],
  apRanks: Record<string, number> | null,
  // Multi-pick periods (the 2027 Elite Eight pair): `avoid` holds the
  // opponents of teams already chosen for this entry, so an automatic pair
  // never takes both sides of one game (one of them would be certain to
  // lose). `slots` is how many picks are still to be chosen: when every
  // team on the best seed line will be taken anyway, their order does not
  // matter and no AP ranking is needed.
  options: { avoid?: string[]; slots?: number } = {}
): { team: string | null; needsRankings: boolean; nameOrderTie?: boolean } {
  const usedTeamSet = new Set(usedTeams)
  const avoid = new Set(options.avoid ?? [])
  const slots = Math.max(1, Math.trunc(options.slots ?? 1))
  const usedSeedSet = new Set(usedSeeds.filter((seed) => Number.isInteger(seed) && seed >= 1 && seed <= 16))
  const candidates: SeedCandidate[] = []

  for (const game of games) {
    if (!game.round_label) continue
    for (const [team, seed] of [
      [game.away_team, game.away_seed],
      [game.home_team, game.home_seed],
    ] as const) {
      if (usedTeamSet.has(team) || seed === null || seed < 1 || seed > 16) continue
      candidates.push({ team, seed, apRank: apRanks?.[team] ?? Number.MAX_SAFE_INTEGER })
    }
  }

  const open = candidates.filter((candidate) => !avoid.has(candidate.team))
  const eligible = open.length ? open : candidates
  const fresh = eligible.filter((candidate) => !usedSeedSet.has(candidate.seed))
  const pool = fresh.length ? fresh : eligible
  if (!pool.length) return { team: null, needsRankings: false }
  const bestSeed = Math.min(...pool.map((candidate) => candidate.seed))
  const line = pool.filter((candidate) => candidate.seed === bestSeed)
  if (line.length > 1 && apRanks === null) {
    if (line.length > slots) return { team: null, needsRankings: true }
    // Every team on this line is taken within the remaining picks.
    line.sort((a, b) => a.team.localeCompare(b.team))
    return { team: line[0].team, needsRankings: false }
  }
  // With a snapshot, an unranked team sorts after every ranked one. Two
  // teams the snapshot cannot separate (both unranked) keep the existing
  // name order, but the caller is told so it can surface it to the organizer.
  line.sort((a, b) => a.apRank - b.apRank || a.team.localeCompare(b.team))
  const nameOrderTie = line.length > 1 && line[0].apRank === line[1].apRank
  return { team: line[0].team, needsRankings: false, nameOrderTie }
}

export function autoAssignHighestSeed(
  games: Game[],
  usedTeams: string[],
  usedSeeds: number[],
  apRanks: Record<string, number>
): string | null {
  return highestSeedChoice(games, usedTeams, usedSeeds, apRanks).team
}

// Format a UTC date as a human-readable Central time string
export function formatCentralTime(utcDate: Date | string): string {
  const d = typeof utcDate === 'string' ? new Date(utcDate) : utcDate
  return d.toLocaleString('en-US', {
    timeZone: CHICAGO_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

// Participant-facing clock times. The browser's zone is used when it can be
// detected; everything else (server render, no JS, a failed or invalid
// detection) falls back to Central, the pool's own zone. The offset always
// comes from Intl for the deadline's own instant, so a March date after the US
// clock change prints daylight time even if today is still winter. This is
// display only: locking is decided by the database and the server.
export const FALLBACK_TIME_ZONE = CHICAGO_TZ

export function resolveTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return FALLBACK_TIME_ZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return FALLBACK_TIME_ZONE
  }
}

export function formatClockParts(
  instant: Date | string | null | undefined,
  timeZone?: string | null
): { time: string; zone: string } | null {
  if (!instant) return null
  const date = typeof instant === 'string' ? new Date(instant) : instant
  if (isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: resolveTimeZone(timeZone),
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return { time: `${get('hour')}:${get('minute')} ${get('dayPeriod')}`, zone: get('timeZoneName') }
}

// "5:00 PM CST", or "5:00 PM" when the zone label is left off.
export function formatClock(
  instant: Date | string | null | undefined,
  timeZone?: string | null,
  withZone = true
): string {
  const parts = formatClockParts(instant, timeZone)
  if (!parts) return 'TBD'
  return withZone && parts.zone ? `${parts.time} ${parts.zone}` : parts.time
}

// "12:42 - 2nd Half" as "12:42 2nd Half", which breaks only between its two
// parts when the column is narrow.
export function formatGameClock(statusText: string): string {
  return statusText.split(' - ').map((part) => (part.length <= 8 ? part.replace(/ /g, '\u00a0') : part)).join(' ')
}

// "Sat, Mar 21" — the label for a slate, which is now the period name.
export function formatSlateDate(slateDate: string): string {
  // slate_date is a bare YYYY-MM-DD; parse as local noon so no timezone shift
  // can roll it onto the adjacent day.
  const d = new Date(`${slateDate}T12:00:00`)
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}
