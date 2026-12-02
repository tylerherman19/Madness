export interface ContestUpdate {
  pickVersion: string
  boardVersion: string
  busy: boolean
  nextLock: string | null
  conserve: boolean
}

export function updateVersion(update: ContestUpdate, view: 'board' | 'pick'): string {
  return view === 'board' ? update.boardVersion : update.pickVersion
}

export function contestPollMs(update: ContestUpdate | null, now = Date.now(), view: 'board' | 'pick' = 'board'): number {
  if (!update) return 120_000
  const cadence = update.busy ? (update.conserve && view === 'board' ? 90_000 : 35_000) : 300_000
  if (!update.nextLock) return cadence
  const until = new Date(update.nextLock).getTime() - now
  return until > 0 ? Math.min(cadence, until + 1_000) : cadence
}
