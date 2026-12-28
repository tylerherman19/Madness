import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as competition from './competition.ts'
import * as deadline from './deadline.ts'

// The public spreadsheet's own route code runs here; only the database, the
// framework and the xlsx writer are replaced. The writer hands back the rows.

type Row = Record<string, unknown>
const NOON = '2099-03-20T17:00:00.000Z'
const slates = [
  { id: 'past', slate_number: 1, slate_date: '2099-03-19', season_year: 2099, is_active: false, locks_at: '2099-03-19T17:00:00.000Z' },
  { id: 'today', slate_number: 2, slate_date: '2099-03-20', season_year: 2099, is_active: true, locks_at: NOON },
]
const game = (slate_id: string, home_team: string, away_team: string, tip_time: string, result: string) =>
  ({ slate_id, home_team, away_team, tip_time, result, round_label: null, time_tbd: false })
const pastGame = game('past', 'OLDWIN', 'OLDLOSS', '2099-03-19T17:00:00.000Z', 'home_win')
const players = ['Ann', 'Ben', 'Cat', 'Dee'].map((full_name) => ({ id: full_name, full_name, status: 'alive', elimination_slate: null }))
const pick = (player_id: string, slate_id: string, team: string) => ({ player_id, slate_id, team })
const picks = [
  pick('Ann', 'past', 'OLDWIN'), pick('Ben', 'past', 'OLDWIN'), pick('Cat', 'past', 'OLDWIN'), pick('Dee', 'past', 'OLDWIN'),
  pick('Ann', 'today', 'EARLY'), pick('Ben', 'today', 'LATE'), pick('Cat', 'today', 'EARLY'), pick('Cat', 'today', 'LATE'),
]

function exporter(at: string, early: string, late: string) {
  const games = [pastGame, game('today', 'EARLY', 'X', NOON, early), game('today', 'LATE', 'Y', '2099-03-20T23:00:00.000Z', late)]
  const tables: Record<string, Row[]> = { slates, players, picks, games }
  const query = (rows: Row[]) => {
    const q = { select: () => q, not: () => q, order: () => q, then: (resolve: (value: unknown) => void) => resolve({ data: rows, error: null }) }
    return q
  }
  const db = { from: (table: string) => query(tables[table]) }
  let sheet: Row[][] = []
  const dependencies: Record<string, unknown> = {
    '@/lib/db': { allRows: async (rows: PromiseLike<unknown>) => rows },
    'write-excel-file/node': { __esModule: true, default: (rows: Row[][]) => { sheet = rows; return { toBuffer: async () => Buffer.from('xlsx') } } },
    '@/lib/competition': competition,
    '@/lib/deadline': deadline,
    '@/lib/pool': { getPoolConfig: async () => ({ competition_mode: 'regular-season', season_year: 2099 }) },
    '@/lib/testMode': { getDb: async () => db, getEffectiveNow: async () => new Date(at), isTestMode: async () => false },
    '@/lib/seasonData': { loadAll: async (_db: unknown, table: string) => tables[table] },
    '@/lib/alerts': { serverError: (_where: string, error: unknown) => { throw error } },
  }
  const exports: Record<string, unknown> = {}
  const code = ts.transpileModule(readFileSync(new URL('../app/api/grid/export/route.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('require', 'exports', code)((name: string) => {
    assert.ok(name in dependencies, `Unexpected test dependency: ${name}`)
    return dependencies[name]
  }, exports)
  const get = async (): Promise<Record<string, unknown[]>> => {
    const response = await (exports.GET as () => Promise<Response>)()
    assert.equal(response.status, 200)
    return Object.fromEntries(sheet.slice(1).map((row) => [row[0].value, row.slice(1).map((cell) => cell.value)]))
  }
  return { games, get }
}
const download = (at: string, early: string, late: string) => exporter(at, early, late).get()

test('before the lock the download hides today and keeps finished days', async () => {
  assert.deepEqual(await download('2099-03-20T16:59:00.000Z', 'pending', 'pending'), {
    Ann: ['OLDWIN', 'Hidden'], Ben: ['OLDWIN', 'Hidden'], Cat: ['OLDWIN', 'Hidden'], Dee: ['OLDWIN', ''],
  })
})

test('after the lock the download still hides picks whose games are not over', async () => {
  const rows = await download('2099-03-20T17:30:00.000Z', 'pending', 'pending')
  assert.deepEqual(rows, {
    Ann: ['OLDWIN', 'Hidden'], Ben: ['OLDWIN', 'Hidden'], Cat: ['OLDWIN', 'Hidden'], Dee: ['OLDWIN', ''],
  })
  assert.doesNotMatch(JSON.stringify(rows), /EARLY|LATE/)
})

test('each pick appears in the download when its own game is over', async () => {
  const rows = await download('2099-03-20T20:00:00.000Z', 'away_win', 'pending')
  assert.deepEqual([rows.Ann[1], rows.Ben[1], rows.Cat[1]], ['EARLY', 'Hidden', 'EARLY / Hidden'])
})

test('once every game is over, or canceled, the download shows all picks', async () => {
  const rows = await download('2099-03-21T04:00:00.000Z', 'home_win', 'void')
  assert.deepEqual([rows.Ann[1], rows.Ben[1], rows.Cat[1]], ['EARLY', 'LATE', 'EARLY / LATE'])
})

test('a shared copy lasts ten real seconds, even when the pool clock is far ahead', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2098-12-28T12:00:00.000Z') })
  const { games, get } = exporter('2099-03-20T20:00:00.000Z', 'pending', 'pending')
  assert.equal((await get()).Ann[1], 'Hidden')
  games[1].result = 'home_win'
  t.mock.timers.tick(9_000)
  assert.equal((await get()).Ann[1], 'Hidden')
  t.mock.timers.tick(2_000)
  assert.equal((await get()).Ann[1], 'EARLY')
})
