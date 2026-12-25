// The pick grid as it is sent to the browser. A season is a few hundred
// thousand characters of table markup, nearly all of it repeated or empty, so
// the page sends this compact form and the table is built from it.

export type GridOutcome = 'won' | 'lost' | 'pending'

// 0: no pick. 1: a pick that is still hidden. Otherwise the outcome's code
// followed by the teams.
export type GridCell = 0 | 1 | [outcome: 0 | 1 | 2, ...teams: string[]]
export type GridRow = [name: string, out: 0 | 1, ...cells: GridCell[]]
export interface GridColumn { label: string; date: string }

const OUTCOMES: GridOutcome[] = ['pending', 'won', 'lost']

export function packCell(teams: string[], revealed: boolean, outcome: GridOutcome): GridCell {
  if (!teams.length) return 0
  if (!revealed) return 1
  return [OUTCOMES.indexOf(outcome) as 0 | 1 | 2, ...teams]
}

// Days at the end with nothing in them (every day still to come) are left out.
export function packRow(name: string, out: boolean, cells: GridCell[]): GridRow {
  let end = cells.length
  while (end > 0 && cells[end - 1] === 0) end--
  return [name, out ? 1 : 0, ...cells.slice(0, end)]
}

export function cellAt(row: GridRow, index: number): GridCell {
  return (row[index + 2] as GridCell | undefined) ?? 0
}

export function unpackCell(cell: GridCell): { kind: 'none' } | { kind: 'hidden' } | { kind: 'picks'; outcome: GridOutcome; teams: string[] } {
  if (cell === 0) return { kind: 'none' }
  if (cell === 1) return { kind: 'hidden' }
  const [outcome, ...teams] = cell
  return { kind: 'picks', outcome: OUTCOMES[outcome], teams }
}
