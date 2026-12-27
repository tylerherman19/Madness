// The demo's clock, for the server and the browser alike. It is always the
// fourth day of the tournament: the same three hours, from 5:20 to 8:20 PM
// Central on Sunday, March 21, 2027, play at normal speed over and over. The
// time is worked out from the real one, so every visitor sees the same moment
// and nothing has to be stored.
export const DEMO_OPENS = Date.parse('2027-03-21T17:20:00-05:00')
export const DEMO_LOOP_MS = 3 * 60 * 60 * 1000

export const demoTime = (real: number): number => DEMO_OPENS + (real % DEMO_LOOP_MS)

// The minutes of those three hours at which a game ends (checked against
// ./data.json by the demo's tests).
export const DEMO_GAMES_END = [7, 42, 82, 177]

// Part of every shared cache key in the demo: it changes when a game ends, and
// every five minutes.
export function demoVersion(real = Date.now()): string {
  const minute = (real % DEMO_LOOP_MS) / 60_000
  return `${DEMO_GAMES_END.filter((end) => end <= minute).length}-${Math.floor(minute / 5)}`
}
