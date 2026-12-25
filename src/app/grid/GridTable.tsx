'use client'

import { memo, startTransition, useEffect, useState } from 'react'
import TeamLogo from '@/app/components/TeamLogo'
import s from '@/app/components/pp.module.css'
import { cellAt, unpackCell, type GridColumn, type GridRow } from '@/lib/gridWire'
import type { TeamBrandDirectory } from '@/lib/teamBrand'

// Rows drawn straight away: more than fit on a tall screen.
const FIRST_ROWS = 40
// About one row's height, to hold the rest's space for the moment before they are drawn.
const ROW_PX = 34

// Every entry's picks by day. The first screenful is drawn at once and the
// rest right behind it, so opening the page never waits on a full table.
// `shown` is how many of the days are drawn: the days after the next one wait
// until they are asked for.
export default memo(function GridTable({ columns, rows, brands, activeIndex, shown, onAllRows }: {
  columns: GridColumn[]
  rows: GridRow[]
  brands: TeamBrandDirectory
  activeIndex: number
  shown: number
  onAllRows: () => void // every row is drawn, so the columns have their final widths
}) {
  const [all, setAll] = useState(rows.length <= FIRST_ROWS)
  useEffect(() => { startTransition(() => setAll(true)) }, [])
  useEffect(() => { if (all) onAllRows() }, [all, onAllRows])
  const days = columns.slice(0, shown)
  return (
    <table className={s.gridTable}>
      <thead>
        <tr>
          <th scope="col">Entry</th>
          {days.map((column, index) => (
            <th scope="col" key={index} data-current={index === activeIndex || undefined}>
              {column.label}
              <small>{column.date}</small>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr><td colSpan={days.length + 1} className={s.gridEmpty}>No entries yet.</td></tr>
        )}
        {(all ? rows : rows.slice(0, FIRST_ROWS)).map((row, r) => {
          const alive = !row[1]
          return (
            <tr key={r} data-out={!alive}>
              <th scope="row">{row[0]}</th>
              {days.map((_, index) => {
                const current = index === activeIndex || undefined
                const cell = unpackCell(cellAt(row, index))
                if (cell.kind === 'none') return <td key={index} data-current={current} className={s.gridNone} aria-label={index <= activeIndex && alive ? 'No pick' : undefined}>{current && alive ? '–' : ''}</td>
                if (cell.kind === 'hidden') return <td key={index} data-current={current} className={s.gridNone}>Pick in</td>
                return (
                  <td key={index} data-current={current} data-result={cell.outcome}>
                    {cell.teams.map((team) => (
                      <span className={s.teamLine} key={team}><TeamLogo team={team} brands={brands} size={18} />{team}</span>
                    ))}
                    {cell.outcome !== 'pending' && <span className="sr-only">, {cell.outcome}</span>}
                  </td>
                )
              })}
            </tr>
          )
        })}
        {!all && <tr aria-hidden="true"><td colSpan={days.length + 1} style={{ height: (rows.length - FIRST_ROWS) * ROW_PX }} /></tr>}
      </tbody>
    </table>
  )
})
