// The Elite Eight pair is saved as one request that names, for each team, the
// saved pick it replaces. Shared by the players' form and the organizer's.

export interface SavedHalf { id: string; team: string; updatedAt?: string }
export interface PairGame { slateId: string; teams: string[] }
export interface PairHalf { team: string; slate_id: string; pick_id: string | null; expected: string | null }

// Teams that are kept stay in their own saved pick; a new team takes over the
// pick that is being given up. Null when a team is no longer on the schedule.
export function pairRequest(teams: string[], saved: SavedHalf[], games: PairGame[]): PairHalf[] | null {
  const replaced = saved.filter((pick) => !teams.includes(pick.team))
  const halves: PairHalf[] = []
  for (const team of teams) {
    const game = games.find((g) => g.teams.includes(team))
    if (!game) return null
    const old = saved.find((pick) => pick.team === team) ?? replaced.shift()
    halves.push({ team, slate_id: game.slateId, pick_id: old?.id ?? null, expected: old?.updatedAt ?? null })
  }
  return halves
}

export function sameTeams(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((team) => b.includes(team))
}
