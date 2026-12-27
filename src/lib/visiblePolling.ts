type PollOptions<T> = {
  load: (signal: AbortSignal) => Promise<T>
  onValue: (value: T) => void
  onError?: () => void
  delay: (value: T) => number
  initialDelay?: number
}

// The demo shares the real site's free server time, so a demo tab left open and
// untouched for two hours stops asking until somebody touches it.
const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === 'true'
const DEMO_IDLE_MS = 2 * 60 * 60 * 1000
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const

// One in-flight request per polling instance. A hidden tab keeps its last
// successful value and does not schedule another request until it is visible.
export function pollWhileVisible<T>({ load, onValue, onError, delay, initialDelay = 0 }: PollOptions<T>) {
  let stopped = false
  let timer: number | undefined
  let controller: AbortController | null = null
  let failures = 0
  let retryAfter = 0
  let lastStarted = -Infinity
  let lastTouched = Date.now()

  function schedule(ms: number) {
    window.clearTimeout(timer)
    if (!stopped && !document.hidden && !(DEMO && Date.now() - lastTouched > DEMO_IDLE_MS)) {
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

  function touched() {
    const idle = Date.now() - lastTouched > DEMO_IDLE_MS
    lastTouched = Date.now()
    if (idle) revisit()
  }

  if (DEMO) for (const event of TOUCHES) window.addEventListener(event, touched, { passive: true })
  document.addEventListener('visibilitychange', revisit)
  window.addEventListener('focus', revisit)
  schedule(initialDelay)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    controller?.abort()
    if (DEMO) for (const event of TOUCHES) window.removeEventListener(event, touched)
    document.removeEventListener('visibilitychange', revisit)
    window.removeEventListener('focus', revisit)
  }
}

export async function fetchPollValue<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Poll request failed with ${response.status}`)
  return await response.json() as T
}
