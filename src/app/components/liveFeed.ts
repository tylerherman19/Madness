'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { preload } from 'react-dom'
import { fetchPollValue, pollWhileVisible } from '@/lib/visiblePolling'

// One copy of each live feed (the score ticker, the sweat board) for the whole
// tab. Every page draws its own header and ticker, so moving between pages
// unmounts and remounts whatever reads a feed; keeping the last answer here
// means the next page paints with it at once and only then asks for a newer one.

export interface FeedSnapshot<T> {
  data: T | null
  settled: boolean // an answer, or a failure, has come back
  failed: boolean // the latest request failed; `data` is the last good answer
  at: number | null // when `data` arrived
}

interface Feed<T> {
  snapshot: FeedSnapshot<T>
  listeners: Set<() => void>
  start: () => void
  stop: (() => void) | null
  idle?: number
}

const EMPTY: FeedSnapshot<never> = { data: null, settled: false, failed: false, at: null }
// Polling outlives the page by this much, so a page change doesn't restart it.
const LINGER_MS = 1_000
const WARM_MS = 10_000
// An answer older than this is not shown on arrival: scores have moved on.
const KEEP_MS = 120_000

const feeds = new Map<string, Feed<unknown>>()

function feedFor<T>(url: string, delay: (value: T) => number): Feed<T> {
  const existing = feeds.get(url) as Feed<T> | undefined
  if (existing) return existing
  const publish = (next: Partial<FeedSnapshot<T>>) => {
    feed.snapshot = { ...feed.snapshot, settled: true, ...next }
    feed.listeners.forEach((listener) => listener())
  }
  const feed: Feed<T> = {
    snapshot: EMPTY,
    listeners: new Set(),
    stop: null,
    start: () => {
      feed.stop?.()
      feed.stop = pollWhileVisible<T>({
        load: (signal) => fetchPollValue<T>(url, signal),
        onValue: (data) => publish({ data, failed: false, at: Date.now() }),
        onError: () => publish({ failed: true }),
        delay,
        steady: (data) => !!(data as { hasLiveGames?: boolean }).hasLiveGames,
      })
    },
  }
  feeds.set(url, feed as Feed<unknown>)
  return feed
}

// Starts a feed ahead of the page that shows it, for a visitor on their way
// there. Dropped again if no page picks it up.
export function warmLiveFeed<T>(url: string, delay: (value: T) => number) {
  const feed = feedFor(url, delay)
  if (feed.stop) return
  feed.start()
  feed.idle = window.setTimeout(() => { feed.stop?.(); feed.stop = null }, WARM_MS)
}

// `delay` must be a stable function (declared outside the component).
export function useLiveFeed<T>(url: string, delay: (value: T) => number): FeedSnapshot<T> & { retry: () => void } {
  // In the page's HTML, tell the browser to fetch the feed now instead of
  // after the scripts have loaded and run. The first poll then reuses it.
  if (typeof window === 'undefined') preload(url, { as: 'fetch', crossOrigin: 'anonymous' })

  const subscribe = useCallback((listener: () => void) => {
    const feed = feedFor(url, delay)
    window.clearTimeout(feed.idle)
    feed.listeners.add(listener)
    if (!feed.stop) feed.start()
    return () => {
      feed.listeners.delete(listener)
      if (feed.listeners.size > 0) return
      feed.idle = window.setTimeout(() => { feed.stop?.(); feed.stop = null }, LINGER_MS)
    }
  }, [url, delay])
  const read = useCallback((): FeedSnapshot<T> => {
    const feed = feedFor(url, delay)
    if (!feed.stop && feed.snapshot.at !== null && Date.now() - feed.snapshot.at > KEEP_MS) feed.snapshot = EMPTY
    return feed.snapshot
  }, [url, delay])
  // While the server's HTML is being taken over there is nothing yet, as there
  // was on the server; the copy in memory follows straight after.
  const snapshot = useSyncExternalStore(subscribe, read, () => EMPTY as FeedSnapshot<T>)
  const retry = useCallback(() => feedFor(url, delay).start(), [url, delay])
  return { ...snapshot, retry }
}
