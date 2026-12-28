'use client'

import { useState, type ReactNode } from 'react'
import { useEased } from './useEased'
import s from './pp.module.css'

// Content behind a "Show" button. Opens and closes by height, so what is below
// it glides instead of jumping.
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  const { shown, panel } = useEased(open, 'grid-template-rows')
  return shown ? <div {...panel} className={s.reveal}><div>{children}</div></div> : null
}

// The same for a <details>, whose content stays in the page for search engines.
export function RevealDetails({ summary, className, children }: { summary: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { shown, panel } = useEased(open, 'grid-template-rows')
  return (
    <details
      className={className}
      open={shown}
      // Opened by the browser itself, for "find in page".
      onToggle={(event) => { if (event.currentTarget.open && !shown) setOpen(true) }}
    >
      <summary onClick={(event) => { event.preventDefault(); setOpen(!open) }}>{summary}</summary>
      <div {...panel} className={s.reveal}><div>{children}</div></div>
    </details>
  )
}
