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

// Before the lock the board version changes with every pick anyone saves, and a
// refresh renders the whole page again. The count of picks in can wait this long.
export const PICK_COUNT_REFRESH_MS = 300_000

// How old an open page must be before a new version makes it refresh. After the
// lock the same version covers automatic picks and corrections, shown at once.
export function refreshAgeMs(from: ContestUpdate | null, to: ContestUpdate | null, beforeLock: boolean): number {
  return beforeLock && from && to && from.pickVersion === to.pickVersion ? PICK_COUNT_REFRESH_MS : 1_000
}

export function contestPollMs(update: ContestUpdate | null, now = Date.now(), view: 'board' | 'pick' = 'board'): number {
  if (!update) return 120_000
  const cadence = update.busy ? (update.conserve && view === 'board' ? 120_000 : 60_000) : 300_000
  if (!update.nextLock) return cadence
  const until = new Date(update.nextLock).getTime() - now
  return until > 0 ? Math.min(cadence, until + 1_000) : cadence
}
