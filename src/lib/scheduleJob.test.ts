import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as march2027 from './march2027.ts'
import { centralClock, reminderWindow } from './operationPolicy.ts'

// The schedule workload must store tomorrow as well as today, so a player
// whose pick wins this afternoon can pick tomorrow's games tonight.
function runSchedule(failing: string[] = [], pool: object = { season_year: 2027 }, at = '2026-12-31T20:00:00Z') {
  const calls: { name: string; args: unknown }[] = []
  let modeRefreshes = 0
  const synced: string[] = []
  const recovered: string[] = []
  const dependencies: Record<string, unknown> = {
    'server-only': {}, './syncResults': {}, './autoAssign': {}, './advanceSlate': {}, './reminders': {}, './notificationWorker': {},
    './march2027': march2027,
    './operationPolicy': { centralClock, reminderWindow },
    './espnSync': { syncSlateFromEspn: async (_db: unknown, date: string) => {
      synced.push(date)
      return failing.includes(date) ? { ok: false, error: 'ESPN unavailable' } : { ok: true, slateId: `slate-${date}` }
    } },
    './pool': { getPoolConfig: async () => pool },
    './incidents': { resolveRecoveredForWorkload: async (_db: unknown, workload: string) => { recovered.push(workload) } },
    './grading': {}, './seasonData': {}, './db': {}, './revalidateContest': { revalidateContest() {}, revalidateModeChange() { modeRefreshes++ } },
  }
  const exports: { runTournamentJob?: (db: unknown, kind: string, now: Date) => Promise<unknown> } = {}
  new Function('require', 'exports', ts.transpileModule(readFileSync(new URL('./tournamentJobs.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)((name: string) => {
    assert.ok(name in dependencies, `Unexpected test dependency: ${name}`)
    return dependencies[name]
  }, exports)
  const db = { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: name === 'claim_operation' ? 'token' : true, error: null } } }
  return { synced, recovered, opened: () => ({ calls: calls.filter(call => call.name === 'open_march_2027').map(call => call.args), modeRefreshes }), run: () => exports.runTournamentJob!(db, 'schedule', new Date(at)) }
}

test('the schedule workload syncs today and tomorrow in Central time', async () => {
  const job = runSchedule()
  await job.run()
  assert.deepEqual(job.synced, ['20261231', '20270101'])
  assert.deepEqual(job.recovered, ['schedule'], 'a successful run closes the job\'s recovered incidents')
})

test('a failed tomorrow fails the workload so it is retried', async () => {
  const job = runSchedule(['20270101'])
  await assert.rejects(job.run(), /ESPN unavailable/)
  assert.deepEqual(job.recovered, [], 'a failed run closes nothing')
})

test('the countdown ends by itself: March 18 opens as soon as its games are synced', async () => {
  const march = { season_year: 2027, competition_mode: 'march-madness', status: 'upcoming' }
  const waiting = runSchedule([], march, '2027-03-17T20:00:00Z')
  await waiting.run()
  assert.deepEqual(waiting.synced, ['20270318'])
  assert.deepEqual(waiting.opened(), { calls: [{ p_slate: 'slate-20270318', p_actor: 'system' }], modeRefreshes: 1 })

  const live = runSchedule([], { ...march, status: 'live' }, '2027-03-17T20:00:00Z')
  await live.run()
  assert.deepEqual(live.opened(), { calls: [], modeRefreshes: 0 })
})
