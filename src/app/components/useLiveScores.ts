'use client'

import { useEffect, useState } from 'react'
import type { LiveScoresResponse } from '@/app/api/live-scores/route'
import { nextPollMs } from '@/lib/livePolling'
import { fetchPollValue, pollWhileVisible } from '@/lib/visiblePolling'

type Snapshot = { data: LiveScoresResponse | null; settled: boolean }
const initial: Snapshot = { data: null, settled: false }
const feeds = new Map<string, {
  snapshot: Snapshot
  listeners: Set<(snapshot: Snapshot) => void>
  stop: () => void
}>()

// The schedule page also includes the global ticker. Both use one timer and
// one request per tab, while production and test-mode feeds stay separate.
export function useLiveScores(sandbox: boolean): Snapshot {
  const url = sandbox ? '/api/live-scores?sandbox=1' : '/api/live-scores'
  const [state, setState] = useState({ url, snapshot: initial })
  useEffect(() => {
    const listen = (snapshot: Snapshot) => setState({ url, snapshot })
    let feed = feeds.get(url)
    if (!feed) {
      const shared = { snapshot: initial, listeners: new Set<(snapshot: Snapshot) => void>(), stop: () => {} }
      function publish(data: LiveScoresResponse | null) {
        shared.snapshot = { data, settled: true }
        shared.listeners.forEach((listener) => listener(shared.snapshot))
      }
      shared.stop = pollWhileVisible({
        load: (signal) => fetchPollValue<LiveScoresResponse>(url, signal),
        onValue: publish,
        onError: () => { if (!shared.snapshot.settled) publish(null) },
        delay: (value) => nextPollMs(value.games, value.hasLiveGames),
      })
      feed = shared
      feeds.set(url, feed)
    }
    feed.listeners.add(listen)
    const reset = window.setTimeout(() => listen(feed.snapshot), 0)
    return () => {
      window.clearTimeout(reset)
      feed.listeners.delete(listen)
      if (feed.listeners.size === 0) {
        feed.stop()
        feeds.delete(url)
      }
    }
  }, [url])
  return state.url === url ? state.snapshot : initial
}
