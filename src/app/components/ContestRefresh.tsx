'use client'
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { countdownOffsetMs } from '@/lib/clockOffset'
import { contestPollMs, refreshAgeMs, updateVersion, type ContestUpdate } from '@/lib/contestUpdatePolicy'
import { fetchPollValue, pollWhileVisible } from '@/lib/visiblePolling'
import { FRESH_MS, useFreshCopy } from './FreshCopy'

export default function ContestRefresh({ sandbox, view, initial, deadline, serverNow, refreshPersonalOnFocus = false }: {
  sandbox: boolean
  view: 'board' | 'pick'
  initial: ContestUpdate | null
  deadline?: string | null
  serverNow?: string
  refreshPersonalOnFocus?: boolean
}) {
  const router = useRouter()
  const checkedAge = useRef(false)
  const personal = view === 'pick' || refreshPersonalOnFocus
  useFreshCopy(serverNow, personal)

  useEffect(() => {
    let version = initial ? updateVersion(initial, view) : null
    let shown = initial
    // A page kept from an earlier visit, or built ahead, is shown at once and
    // asks straight away whether it is out of date. Only on arrival, so a copy
    // that comes back just as old cannot keep asking.
    const old = !checkedAge.current && !!initial && !!serverNow && Date.now() - Date.parse(serverNow) > FRESH_MS
    checkedAge.current = true
    let lastRefresh = old ? 0 : Date.now()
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
      initialDelay: old ? 0 : contestPollMs(initial, now(), view),
      delay: (next) => contestPollMs(next, now(), view),
      onValue: (next) => {
        const current = next ? updateVersion(next, view) : null
        if ((current !== version || !current) && refresh(refreshAgeMs(shown, next, !!deadline && Date.parse(deadline) > now()))) {
          version = current
          shown = next
        }
      },
    })

    // The clock crossing is meaningful even if no database row has changed.
    // The server still determines whether the newly fetched view may reveal.
    const untilLock = deadline ? Date.parse(deadline) - now() : 0
    const lockTimer = untilLock > 0 && untilLock < 2 ** 31 - 1
      ? window.setTimeout(() => refresh(0), untilLock + 100)
      : undefined
    // Personal picks may have changed in another browser since the last visit.
    const refreshPersonal = () => { if (personal) refresh(60_000) }
    window.addEventListener('focus', refreshPersonal)
    return () => {
      stopPolling()
      window.clearTimeout(lockTimer)
      window.removeEventListener('focus', refreshPersonal)
    }
  }, [deadline, initial, personal, router, sandbox, serverNow, view])

  return null
}
