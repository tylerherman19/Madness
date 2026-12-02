type PollOptions<T> = {
  load: (signal: AbortSignal) => Promise<T>
  onValue: (value: T) => void
  onError?: () => void
  delay: (value: T) => number
  initialDelay?: number
}

// One in-flight request per polling instance. A hidden tab keeps its last
// successful value and does not schedule another request until it is visible.
export function pollWhileVisible<T>({ load, onValue, onError, delay, initialDelay = 0 }: PollOptions<T>) {
  let stopped = false
  let timer: number | undefined
  let controller: AbortController | null = null
  let failures = 0
  let retryAfter = 0
  let lastStarted = -Infinity

  function schedule(ms: number) {
    window.clearTimeout(timer)
    if (!stopped && !document.hidden) {
      timer = window.setTimeout(run, Math.max(ms, retryAfter - Date.now()))
    }
  }

  async function run() {
    if (stopped || document.hidden || controller) return
    controller = new AbortController()
    lastStarted = Date.now()
    let next = 0
    try {
      const value = await load(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]))
      if (stopped) return
      failures = 0
      retryAfter = 0
      onValue(value)
      next = delay(value)
    } catch {
      if (stopped) return
      failures += 1
      retryAfter = Date.now() + Math.min(300_000, 30_000 * 2 ** Math.min(failures - 1, 4))
      onError?.()
    } finally {
      controller = null
      schedule(next)
    }
  }

  function revisit() {
    if (document.hidden) {
      window.clearTimeout(timer)
    } else if (!controller) {
      schedule(Math.max(0, 5_000 - (Date.now() - lastStarted)))
    }
  }

  document.addEventListener('visibilitychange', revisit)
  window.addEventListener('focus', revisit)
  schedule(initialDelay)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    controller?.abort()
    document.removeEventListener('visibilitychange', revisit)
    window.removeEventListener('focus', revisit)
  }
}

export async function fetchPollValue<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Poll request failed with ${response.status}`)
  return await response.json() as T
}
