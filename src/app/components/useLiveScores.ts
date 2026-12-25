'use client'

import type { LiveScoresResponse } from '@/app/api/live-scores/route'
import { nextPollMs } from '@/lib/livePolling'
import { useLiveFeed } from './liveFeed'

const delay = (value: LiveScoresResponse) => nextPollMs(value.games, value.hasLiveGames)

// The schedule page also includes the global ticker. Both use one timer and
// one request per tab, while production and test-mode feeds stay separate.
export function useLiveScores(sandbox: boolean) {
  return useLiveFeed<LiveScoresResponse>(sandbox ? '/api/live-scores?sandbox=1' : '/api/live-scores', delay)
}
