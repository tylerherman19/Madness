import 'server-only'
import { redirect } from 'next/navigation'

// The demo shares the real site's free server time: 240 CPU minutes per 30
// days, or 8 a day. A server that has spent 3 minutes on the demo in one day
// answers with a plain file until the next, which costs no server time. A
// normal day uses a few seconds (docs/demo.md), so only a flood gets here.
const DAILY_CPU_MS = 3 * 60_000
let day = -1
let spentBefore = 0

export function demoBudget(): void {
  const { user, system } = process.cpuUsage()
  const spent = (user + system) / 1000
  const today = Math.floor(Date.now() / 864e5)
  if (today !== day) {
    day = today
    spentBefore = spent
  }
  if (spent - spentBefore > DAILY_CPU_MS) redirect('/demo-resting.html')
}
