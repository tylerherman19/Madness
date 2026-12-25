'use client'

import type { SweatResponse } from '@/app/api/sweat/route'
import { nextPollMs } from '@/lib/livePolling'
import { useLiveFeed, warmLiveFeed } from './liveFeed'

const delay = (body: SweatResponse) => nextPollMs(body.games.map((game) => ({
  state: game.state, kickoff: game.kickoff, timeTbd: game.statusText.toLowerCase().includes('tbd'),
})), body.hasLiveGames)

// Test-mode browsers read a separate, never-cached address (see the route).
const urlFor = (sandbox: boolean) => (sandbox ? '/api/sweat?sandbox=1' : '/api/sweat')

export function useSweatFeed(sandbox: boolean) {
  return useLiveFeed<SweatResponse>(urlFor(sandbox), delay)
}

export const warmSweatFeed = (sandbox: boolean) => warmLiveFeed<SweatResponse>(urlFor(sandbox), delay)
