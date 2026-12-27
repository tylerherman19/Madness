'use client'

import { useEffect, useState } from 'react'
import { countdownOffsetMs } from '@/lib/clockOffset'
import s from './pp.module.css'

const UNITS = [['days', 864e5], ['hours', 36e5], ['minutes', 6e4], ['seconds', 1e3]] as const

// Days, hours, minutes and seconds to the first tip. Runs on the server's
// clock, so the first paint is already right and a wrong phone clock is ignored.
export default function MarchClock({ until, serverNow }: { until: string; serverNow: string }) {
  const [left, setLeft] = useState(Math.max(0, Date.parse(until) - Date.parse(serverNow)))
  useEffect(() => {
    const offset = countdownOffsetMs(serverNow, Date.now())
    const tick = () => setLeft(Math.max(0, Date.parse(until) - (Date.now() + offset)))
    const first = setTimeout(tick, 0)
    const id = setInterval(tick, 1000)
    return () => { clearTimeout(first); clearInterval(id) }
  }, [until, serverNow])
  const parts = UNITS.map(([label, size], i) => {
    const whole = Math.floor((i ? left % UNITS[i - 1][1] : left) / size)
    return { label: whole === 1 ? label.slice(0, -1) : label, text: i ? String(whole).padStart(2, '0') : String(whole) }
  })
  return (
    <div className={s.marchClock} role="timer" aria-label="Time until the first game">
      {parts.map((part, i) => <span key={i}><b>{part.text}</b><small>{part.label}</small></span>)}
    </div>
  )
}
