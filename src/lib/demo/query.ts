// A small, read-only stand-in for the database's web address: the filters,
// orders, ranges and counts the pages use, over rows held in memory. An
// unknown filter throws, so a page that starts using one fails the demo's
// tests instead of showing the wrong rows.
export type Row = Record<string, unknown>
export type Tables = Record<string, Row[]>

const DATE = /^\d{4}-\d\d-\d\d(T|$)/

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number') return a - Number(b)
  const [x, y] = [String(a), String(b)]
  if (DATE.test(x) && DATE.test(y)) return Date.parse(x) - Date.parse(y)
  return x < y ? -1 : x > y ? 1 : 0
}

const like = (pattern: string, flags: string) => new RegExp(`^${pattern
  .replace(/\\([%_\\])|([%_*])|([.+?^${}()|[\]\\])/g, (_all, escaped, wild, special) =>
    escaped ? (escaped === '\\' ? '\\\\' : escaped) : wild ? (wild === '_' ? '.' : '.*') : `\\${special}`)}$`, flags)

function list(value: string): string[] {
  return (value.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map((item) => item.startsWith('"') ? item.slice(1, -1).replace(/\\(.)/g, '$1') : item)
}

function condition(column: string, expression: string): (row: Row) => boolean {
  const dot = expression.indexOf('.')
  const operator = expression.slice(0, dot)
  const value = expression.slice(dot + 1)
  const known = (test: (cell: unknown) => boolean) => (row: Row) => row[column] !== null && row[column] !== undefined && test(row[column])
  switch (operator) {
    case 'not': {
      const inner = condition(column, value)
      return value.startsWith('is.') ? (row) => !inner(row) : (row) => (row[column] ?? null) !== null && !inner(row)
    }
    case 'is': return (row) => String(row[column] ?? null) === value
    case 'eq': return known((cell) => compare(cell, value) === 0)
    case 'neq': return known((cell) => compare(cell, value) !== 0)
    case 'gt': return known((cell) => compare(cell, value) > 0)
    case 'gte': return known((cell) => compare(cell, value) >= 0)
    case 'lt': return known((cell) => compare(cell, value) < 0)
    case 'lte': return known((cell) => compare(cell, value) <= 0)
    case 'in': { const wanted = new Set(list(value)); return known((cell) => wanted.has(String(cell))) }
    case 'like': { const pattern = like(value, 's'); return known((cell) => pattern.test(String(cell))) }
    case 'ilike': { const pattern = like(value, 'is'); return known((cell) => pattern.test(String(cell))) }
    default: throw new Error(`The demo does not support the filter ${column}=${expression}`)
  }
}

const NOT_FILTERS = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'])

// "id, team, players(full_name)": the last is the row the pick belongs to.
function projection(select: string, tables: Tables): (row: Row) => Row {
  const parts = select.replace(/\s/g, '').match(/[^,(]+(\([^)]*\))?/g) ?? ['*']
  const takers = parts.map((part): (row: Row, out: Row) => void => {
    if (part === '*') return (row, out) => { Object.assign(out, row) }
    const embed = /^(\w+)\((.*)\)$/.exec(part)
    if (!embed) return (row, out) => { out[part] = row[part] }
    if (embed[1] !== 'players') throw new Error(`The demo does not support ${part}`)
    const inner = projection(embed[2], tables)
    const byId = new Map(tables.players.map((player) => [player.id, player]))
    return (row, out) => { const player = byId.get(row.player_id); out.players = player ? inner(player) : null }
  })
  return (row) => { const out: Row = {}; for (const take of takers) take(row, out); return out }
}

// PostgREST answers at most this many rows at once.
const PAGE = 1000

export function readTable(table: string, params: URLSearchParams, tables: Tables): { rows: Row[]; from: number; total: number } {
  const tests: ((row: Row) => boolean)[] = []
  for (const [key, value] of params) {
    if (NOT_FILTERS.has(key)) continue
    if (key === 'or') {
      const any = value.slice(1, -1).split(',').map((part) => condition(part.slice(0, part.indexOf('.')), part.slice(part.indexOf('.') + 1)))
      tests.push((row) => any.some((test) => test(row)))
    } else tests.push(condition(key, value))
  }
  const found = (tables[table] ?? []).filter((row) => tests.every((test) => test(row)))
  const order = (params.get('order') ?? '').split(',').filter(Boolean).map((part) => {
    const [column, ...rest] = part.split('.')
    const down = rest.includes('desc')
    return { column, down, nullsFirst: rest.includes('nullsfirst') || (down && !rest.includes('nullslast')) }
  })
  if (order.length) {
    found.sort((a, b) => {
      for (const { column, down, nullsFirst } of order) {
        const [x, y] = [a[column] ?? null, b[column] ?? null]
        if (x === null && y === null) continue
        if (x === null || y === null) return (x === null) === nullsFirst ? -1 : 1
        const by = compare(x, y)
        if (by) return down ? -by : by
      }
      return 0
    })
  }
  const from = Number(params.get('offset') ?? 0)
  const page = found.slice(from, from + Math.min(PAGE, Number(params.get('limit') ?? PAGE)))
  return { rows: page.map(projection(params.get('select') ?? '*', tables)), from, total: found.length }
}
