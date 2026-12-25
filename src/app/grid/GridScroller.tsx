'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import s from '@/app/components/pp.module.css'
import GridTable from './GridTable'
import type { GridColumn, GridRow } from '@/lib/gridWire'
import type { TeamBrandDirectory } from '@/lib/teamBrand'

// The pick grid's scrolling frame. Opens scrolled so today and the next day
// sit at the right edge with the days before them in view; later days are
// one tap away (and only drawn then); a fade on the right edge says there is
// more to scroll to.
export default function GridScroller({ columns, rows, brands, activeIndex, laterCount, label }: {
  columns: GridColumn[]
  rows: GridRow[]
  brands: TeamBrandDirectory
  activeIndex: number
  laterCount: number
  label: string
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [showLater, setShowLater] = useState(false)
  const [more, setMore] = useState({ left: false, right: false })

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => setMore({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 })
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => { el.removeEventListener('scroll', measure); window.removeEventListener('resize', measure) }
  }, [showLater])

  // On arrival: bring today into view, and again once every row is drawn (a
  // long name further down can widen the columns) unless they have scrolled.
  const placed = useRef<number | null>(null)
  const showToday = useCallback(() => {
    const el = wrap.current
    const today = el?.querySelector<HTMLElement>('thead th[data-current=true]')
    if (!el || !today || (placed.current !== null && el.scrollLeft !== placed.current)) return
    const next = today.nextElementSibling as HTMLElement | null
    const target = today.offsetLeft + today.offsetWidth + (next ? next.offsetWidth : 0) - el.clientWidth + 8
    el.scrollLeft = Math.max(0, target)
    placed.current = el.scrollLeft
  }, [])
  useEffect(showToday, [showToday])

  return (
    <>
      <div className={s.gridTools}>
        {laterCount > 0 && (
          <button type="button" className={s.textButton} aria-expanded={showLater} onClick={() => setShowLater(!showLater)}>
            {showLater ? 'Hide later days' : `Show ${laterCount} later ${laterCount === 1 ? 'day' : 'days'}`}
          </button>
        )}
      </div>
      <div className={s.gridFrame} data-more-right={more.right}>
        <div ref={wrap} className={s.gridWrap} role="region" aria-label={label} tabIndex={0}>
          <GridTable columns={columns} rows={rows} brands={brands} activeIndex={activeIndex} shown={showLater ? columns.length : columns.length - laterCount} onAllRows={showToday} />
        </div>
      </div>
    </>
  )
}
