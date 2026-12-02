'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { countdownOffsetMs } from '@/lib/clockOffset'
import { contestPollMs, updateVersion, type ContestUpdate } from '@/lib/contestUpdatePolicy'
import { fetchPollValue, pollWhileVisible } from '@/lib/visiblePolling'

export default function ContestRefresh({ sandbox, view, initial, deadline, serverNow, refreshPersonalOnFocus = false }: {
  sandbox: boolean
  view: 'board' | 'pick'
  initial: ContestUpdate | null
  deadline?: string | null
  serverNow?: string
  refreshPersonalOnFocus?: boolean
}) {
  const router = useRouter()

  useEffect(() => {
    let version = initial ? updateVersion(initial, view) : null
    let lastRefresh = Date.now()
    const refresh = (minimumAge: number) => {
      if (document.hidden || Date.now() - lastRefresh < minimumAge) return false
      lastRefresh = Date.now()
      router.refresh()
      return true
    }
    const offset = sandbox && serverNow ? Date.parse(serverNow) - Date.now() : countdownOffsetMs(serverNow, Date.now())
    const now = () => Date.now() + offset
    const stopPolling = pollWhileVisible({
      load: (signal) => fetchPollValue<ContestUpdate | null>(sandbox ? '/api/contest-update?sandbox=1' : '/api/contest-update', signal),
      initialDelay: contestPollMs(initial, now(), view),
      delay: (next) => contestPollMs(next, now(), view),
      onValue: (next) => {
        const current = next ? updateVersion(next, view) : null
        if ((current !== version || !current) && refresh(1_000)) version = current
      },
    })

    // The clock crossing is meaningful even if no database row has changed.
    // The server still determines whether the newly fetched view may reveal.
    const untilLock = deadline ? Date.parse(deadline) - now() : 0
    const lockTimer = untilLock > 0 && untilLock < 2 ** 31 - 1
      ? window.setTimeout(() => refresh(0), untilLock + 100)
      : undefined
    // Personal picks may have changed in another browser since the last visit.
    const refreshPersonal = () => { if (view === 'pick' || refreshPersonalOnFocus) refresh(60_000) }
    window.addEventListener('focus', refreshPersonal)
    return () => {
      stopPolling()
      window.clearTimeout(lockTimer)
      window.removeEventListener('focus', refreshPersonal)
    }
  }, [deadline, initial, refreshPersonalOnFocus, router, sandbox, serverNow, view])

  return null
}
