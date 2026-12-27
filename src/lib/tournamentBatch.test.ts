import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as march2027 from './march2027.ts'
import * as operationPolicy from './operationPolicy.ts'

type Claimed = { p_key: string }
type Completion = { p_slate: string; p_revision: string }
type Queued = { slate_id: string; revision: string }

function fixture({
  due = () => [],
  queue = [],
  sync = async () => Response.json({ ok: true }),
  grade = async () => {},
}: {
  due?: () => string[]
  queue?: Queued[]
  sync?: () => Promise<Response>
  grade?: (id: string) => Promise<void>
} = {}) {
  const claimed: string[] = []
  const failures: string[] = []
  const acknowledged: Completion[] = []
  const grades: string[] = []
  const db = {
    async rpc(name: string, args: Claimed | Completion) {
      switch (name) {
        case 'madness_due_work': return { data: due(), error: null }
        case 'madness_grading_queue': return { data: queue, error: null }
        case 'claim_operation':
          claimed.push((args as Claimed).p_key)
          return { data: 'lease', error: null }
        case 'madness_complete_grading':
          acknowledged.push(args as Completion)
          return { data: true, error: null }
        case 'finish_operation':
        case 'finish_recurring_operation':
        case 'reconcile_contest':
          return { data: true, error: null }
        default: throw new Error(`Unexpected RPC: ${name}`)
      }
    },
  }
  const dependencies: Record<string, unknown> = {
    'server-only': {}, './autoAssign': {}, './advanceSlate': {}, './reminders': {},
    './notificationWorker': {}, './espnSync': {},
    './march2027': march2027,
    './operationPolicy': operationPolicy,
    './pool': { getPoolConfig: async () => ({ season_year: 2027, competition_mode: 'regular-season' }) },
    './incidents': { resolveRecoveredForWorkload: async () => {} },
    './openMarch': {},
    './revalidateContest': { revalidateContest() {} },
    './syncResults': { syncResults: sync },
    './seasonData': {
      loadGamesForSlates: async (_db: unknown, ids: string[]) => ids.map(slate_id => ({ slate_id, result: 'home_win' })),
      loadAll() { throw new Error('Batch grading must not scan the full season') },
    },
    './db': {
      selectAllIn: async (ids: string[]) => ids.map((id, index) => ({ id, slate_number: index + 1 })),
    },
    './grading': { gradeSlatePicks: async (_db: unknown, id: string) => {
      grades.push(id)
      await grade(id)
      return { advanced: [], eliminated: [] }
    } },
  }
  const out = {} as {
    runDueTournamentJobs: (db: unknown, onFailure: (kind: string) => Promise<void>, clock: () => number) =>
      Promise<{ attempted: string[]; failed: string[]; deferred: string[] }>
  }
  const code = ts.transpileModule(readFileSync(new URL('./tournamentJobs.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('require', 'exports', code)((name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
    return dependencies[name]
  }, out)
  return {
    claimed, grades, failures, acknowledged,
    run: (clock = () => 0) => out.runDueTournamentJobs(db, async kind => { failures.push(kind) }, clock),
  }
}

test('an empty due-work check claims no tasks', async () => {
  const state = fixture()
  assert.deepEqual(await state.run(), { attempted: [], failed: [], deferred: [] })
  assert.deepEqual(state.claimed, [])
})

test('a failed result sync still grades finals that were saved before the failure', async () => {
  let wroteFinal = false
  const state = fixture({
    due: () => wroteFinal ? ['results', 'grading', 'integrity'] : ['results', 'integrity'],
    queue: [{ slate_id: 'late-slate', revision: 'result-revision' }],
    sync: async () => {
      wroteFinal = true
      return Response.json({ ok: false }, { status: 500 })
    },
  })
  assert.deepEqual(await state.run(), {
    attempted: ['results', 'grading', 'integrity'], failed: ['results'], deferred: [],
  })
  assert.deepEqual(state.failures, ['results'])
  assert.deepEqual(state.grades, ['late-slate'])
  assert.deepEqual(state.acknowledged, [{ p_slate: 'late-slate', p_revision: 'result-revision' }])
})

test('a completed slate is acknowledged even if a later queued slate fails', async () => {
  const state = fixture({
    due: () => ['grading'],
    queue: [{ slate_id: 'first', revision: 'one' }, { slate_id: 'second', revision: 'two' }],
    grade: async (id) => { if (id === 'second') throw new Error('Database unavailable') },
  })
  assert.deepEqual((await state.run()).failed, ['grading'])
  assert.deepEqual(state.acknowledged, [{ p_slate: 'first', p_revision: 'one' }])
})

test('a slow worker leaves remaining work unclaimed for a later batch', async () => {
  let elapsed = 0
  const state = fixture({
    due: () => ['results', 'integrity'],
    sync: async () => {
      elapsed = 76_000
      return Response.json({ ok: true })
    },
  })
  assert.deepEqual(await state.run(() => elapsed), {
    attempted: ['results'], failed: [], deferred: ['integrity'],
  })
  assert.deepEqual(state.claimed, ['recurring:results'])
})
