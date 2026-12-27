import * as automationConfig from '../src/lib/automationConfig.ts'
import * as march2027 from '../src/lib/march2027.ts'
import * as competition from '../src/lib/competition.ts'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import ts from 'typescript'
import { PGlite } from '@electric-sql/pglite'

async function loadTs(file, dependencies = {}) {
 const exports = {}
 const code = ts.transpileModule(await readFile(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText
 new Function('require', 'exports', code)(name => {
  if (name === './automationConfig') return automationConfig
  if (name in dependencies) return dependencies[name]
  throw new Error(`Unexpected test dependency: ${name}`)
 }, exports)
 return exports
}
const espn = await loadTs('src/lib/espn.ts', {'server-only': {}, './march2027': march2027})
const paging = await loadTs('src/lib/db.ts')
const teams = await loadTs('src/lib/teams.ts', {'./db': paging})
let feed, hooks
const { syncSlateFromEspn } = await loadTs('src/lib/espnSync.ts', {
 'server-only': {}, 'node:crypto': {randomUUID}, './db': paging, './teams': teams,
 './march2027': march2027, './competition': competition,
 './espn': {...espn, fetchDayScoreboard: async () => feed, fetchApRankings: async () => ({})},
 './slates': {
  getOrCreateSlate: async (_db, date) => {hooks.push(['create', date]); return {id: 'new-slate'}},
  refreshLockTime: async (_db, id) => { hooks.push(['lock', id]); return false },
  renumberSlates: async () => hooks.push(['renumber']),
 },
})
const event = (date = '2026-11-01T20:00:00Z', extra = {}) => ({
 id: 'event', date, competitions: [{timeValid: true, status: {type: {state: 'pre', completed: false}},
  competitors: [{homeAway: 'home', team: {id: '1', abbreviation: 'A'}}, {homeAway: 'away', team: {id: '2', abbreviation: 'B'}}]}], ...extra,
})
// The response cap is deliberately TWO rows: use the real paging helper, and
// ensure a picked period is found even when the first response is truncated.
function fixture({games = [], slates = [], picks = [], directoryError = false, skipUpsert = false, legacy = false} = {}) {
 const state = {games: structuredClone(games), slates: structuredClone(slates), picks: structuredClone(picks), teams: [], audit_log: [], incidents: []}
 const calls = [], incidents = []
 return {state, calls, incidents,
  async rpc(name, args) {
   incidents.push({name, args})
   if (name === 'record_incident') {
    const old = state.incidents.find(row => row.key === args.p_key)
    // Like the real function: reopen and count again on every call.
    if (old) Object.assign(old, {impact: args.p_impact, details: args.p_detail, occurrences: old.occurrences + 1, status: 'open'})
    else state.incidents.push({key: args.p_key, impact: args.p_impact, details: args.p_detail, occurrences: 1, status: 'open'})
   }
   return {error: null}
  },
  from(table) {
   const filters = []; let action, payload, conflict, columns, range, sort, cap
   const query = {
    select(value) {if (legacy) assert.doesNotMatch(value, /home_team_id|away_team_id|game_id/); columns = value; return query},
    eq(key, value) {filters.push(row => row[key] === value); return query},
    in(key, values) {filters.push(row => values.includes(row[key])); return query},
    order(column, options) {sort = [column, options?.ascending !== false]; return query}, limit(n) {cap = n; return query}, range(from, to) {range = [from, to]; return query},
    or() {return query},
    upsert(value, options) {action = 'upsert'; payload = value; conflict = options.onConflict; return query},
    update(value) {action = 'update'; payload = value; return query},
    insert(value) {action = 'insert'; payload = value; return query},
    delete() {action = 'delete'; return query},
    async maybeSingle() {const result = await execute(); return {...result, data: result.data?.[0] ?? null}},
    then(resolve, reject) {return execute().then(resolve, reject)},
   }
   async function execute() {
    calls.push({table, action, columns})
    let rows = state[table].filter(row => filters.every(filter => filter(row)))
    if (action === 'upsert') {
     if (table === 'teams' && directoryError) return {data: null, error: {message: 'Fixture directory failure'}}
     rows = []
     for (const row of payload) {
      if (table === 'games' && skipUpsert) continue
      const existing = state[table].find(old => old[conflict] === row[conflict])
      if (existing) {Object.assign(existing, row); rows.push(existing)}
      else {const saved = {id: randomUUID(), ...row}; state[table].push(saved); rows.push(saved)}
     }
    } else if (action === 'insert') {state[table].push({created_at: state[table].length, ...payload}); rows = [payload]}
    else if (action === 'update') rows.forEach(row => Object.assign(row, payload))
    else if (action === 'delete') state[table] = state[table].filter(row => !rows.includes(row))
    else {
     if (sort) rows = [...rows].sort((a, b) => (a[sort[0]] > b[sort[0]] ? 1 : a[sort[0]] < b[sort[0]] ? -1 : 0) * (sort[1] ? 1 : -1))
     rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + 2)) : rows.slice(0, cap ?? 2)
    }
    return {data: structuredClone(rows), error: null}
   }
   return query
  },
 }
}
async function run(client, events, failedGroups = [], options = {}) {
 hooks = []; feed = {events, failedGroups}
 return syncSlateFromEspn(client, '20261101', 2026, options)
}
const oldFlag = process.env.TOURNAMENT_RELIABILITY_ENABLED
const oldAutomation = process.env.AUTOMATION_V2_ENABLED
process.env.TOURNAMENT_RELIABILITY_ENABLED = 'true'
process.env.AUTOMATION_V2_ENABLED = 'false'
try {
 for (const events of [[event('2026-11-02T20:00:00Z')], [event(), event('2026-11-02T20:00:00Z', {id: 'wrong'})], [event('invalid')], [event(undefined, {competitions: []})]]) {
  const client = fixture()
  const result = await run(client, events)
  assert.equal(result.ok, false); assert.ok(result.partial.length)
  assert.equal(client.calls.length, 0, 'An incomplete date response must make no database reads or writes')
  assert.equal(hooks.length, 0)
 }
 for (const item of [event('2026-11-02T03:00:00Z'), event('2026-11-01T04:00:00Z', {competitions: [{...event().competitions[0], timeValid: false}]})]) {
  const client = fixture()
  assert.equal((await run(client, [item])).ok, true, 'Late UTC tips and Eastern TBD placeholders remain supported')
  assert.equal(client.state.games[0].slate_id, 'new-slate')
 }
 const oldGame = {id: 'game', espn_event_id: 'event', slate_id: 'old-slate', home_team: 'A', away_team: 'B', home_team_id: '1', away_team_id: '2', result: 'pending'}
 for (const legacy of [false, true]) {
  process.env.TOURNAMENT_RELIABILITY_ENABLED = String(!legacy)
  const client = fixture({legacy, games: [oldGame], slates: [{id: 'old-slate', slate_date: '2026-10-31'}], picks: [0,1,2].map(n => ({id: String(n), slate_id: 'old-slate', team: 'A'}))})
  const result = await run(client, [event()])
  assert.equal(result.ok, false); assert.deepEqual(result.reviewGames, ['game'])
  assert.deepEqual(client.state.games, [oldGame]); assert.equal(hooks.length, 0)
  assert.equal(legacy ? client.state.audit_log.length : client.incidents.length, 1)
  assert.equal(client.calls.filter(call => call.table === 'picks').length, 3, 'Pick review reads every capped page')
 }
 process.env.TOURNAMENT_RELIABILITY_ENABLED = 'true'
 const raced = fixture({games: [oldGame], slates: [{id: 'old-slate', slate_date: '2026-10-31'}], skipUpsert: true})
 const racedResult = await run(raced, [event()])
 assert.equal(racedResult.gamesSynced, 0)
 assert.deepEqual(racedResult.reviewGames, ['game'], 'A trigger-skipped concurrent move is reported explicitly')
 assert.deepEqual(raced.state.games, [oldGame])
 const current = {...oldGame, slate_id: 'new-slate'}
 const picked = [{id: 'pick', slate_id: 'new-slate', team: 'A'}]
 const currentDay = [{id: 'new-slate', slate_date: '2026-11-01', is_active: true}]
 const reversed = event()
 reversed.competitions[0].neutralSite = true
 reversed.competitions[0].status.type = {name: 'STATUS_FINAL', state: 'post', completed: true}
 reversed.competitions[0].competitors = [
  {homeAway: 'home', team: {id: '2', abbreviation: 'B'}, score: '78', winner: true},
  {homeAway: 'away', team: {id: '1', abbreviation: 'A'}, score: '72', winner: false},
 ]
 const safe = fixture({games: [current], slates: currentDay, picks: picked})
 const reversedResult = await run(safe, [reversed])
 assert.equal(reversedResult.gamesSynced, 1)
 assert.equal(safe.incidents.length, 0)
 assert.deepEqual(
  [safe.state.games[0].home_team, safe.state.games[0].away_team, safe.state.games[0].home_score, safe.state.games[0].away_score, safe.state.games[0].result],
  ['A', 'B', 72, 78, 'away_win'],
  'A neutral-site flip preserves the pick linkage and credits the actual winner',
 )
 const repeat = fixture({games: safe.state.games.map(game => ({...game, tip_time: game.tip_time.replace('Z', '+00:00')})), slates: currentDay, picks: picked})
 const unchanged = await run(repeat, [reversed], [], {skipUnchanged: true})
 assert.equal(unchanged.changed, false)
 assert.equal(unchanged.gamesSynced, 1, 'An unchanged event still counts as verified')
 assert.ok(!repeat.calls.some(call => call.table === 'games' && call.action === 'upsert'), 'Unchanged results write no game rows')
 const scoreUpdate = structuredClone(reversed)
 scoreUpdate.competitions[0].competitors[0].score = '80'
 assert.equal((await run(repeat, [scoreUpdate], [], {skipUnchanged: true})).changed, true)
 assert.equal(repeat.state.games[0].away_score, 80)
 const changed = structuredClone(reversed)
 changed.competitions[0].competitors[1].team = {id: '3', abbreviation: 'C'}
 const unaffected = {...event(), id: 'unaffected'}
 unaffected.competitions[0].competitors = [{homeAway: 'home', team: {id: '5', abbreviation: 'E'}}, {homeAway: 'away', team: {id: '6', abbreviation: 'F'}}]
 const conflict = fixture({games: [current], slates: currentDay, picks: picked})
 const isolated = await run(conflict, [changed, unaffected])
 assert.equal(isolated.gamesSynced, 1)
 assert.deepEqual(isolated.reviewGames, ['game'])
 assert.deepEqual(conflict.state.games.find(game => game.id === 'game'), current)
 assert.equal(conflict.incidents.length, 1)
 const directory = fixture({directoryError: true})
 assert.match((await run(directory, [event()])).error, /Failed to save team directory/)
 const partial = fixture({games: [{...oldGame, id: 'other', espn_event_id: 'absent', slate_id: 'new-slate'}]})
 assert.equal((await run(partial, [event()], ['SEC'])).ok, true)
 assert.ok(partial.state.games.some(game => game.id === 'other'), 'A failed conference must disable pruning')
 // F-17: two schools ESPN abbreviates the same way on one day are never graded.
 const game = (id, home, away, type, scores) => ({id, date: '2026-11-01T20:00:00Z', competitions: [{timeValid: true, status: {type},
  competitors: [{homeAway: 'home', team: {id: home[1], abbreviation: home[0]}, score: scores?.[0]}, {homeAway: 'away', team: {id: away[1], abbreviation: away[0]}, score: scores?.[1]}]}]})
 const FINAL = {name: 'STATUS_FINAL', state: 'post', completed: true}
 const shared = fixture({slates: currentDay})
 const sharedResult = await run(shared, [game('m1', ['MIA', '10'], ['X', '11'], FINAL, ['70', '60']), game('m2', ['MIA', '20'], ['Y', '21'], FINAL, ['55', '80']), game('ok', ['P', '30'], ['Q', '31'], FINAL, ['90', '80'])])
 assert.equal(sharedResult.ok, true)
 assert.deepEqual(shared.state.games.map(row => [row.espn_event_id, row.result]).sort(), [['m1', 'pending'], ['m2', 'pending'], ['ok', 'home_win']], 'Ambiguous abbreviation leaves both games pending; others grade')
 assert.ok(shared.incidents.some(call => call.args.p_key === 'team-identity:2026-11-01'), 'Ambiguity raises an organizer incident')
 // F-05: a stored final is not erased by a later unclear feed, but is flagged.
 const finalGame = {...current, result: 'home_win', home_score: 72, away_score: 70}
 const postponed = game('event', ['A', '1'], ['B', '2'], {name: 'STATUS_POSTPONED', state: 'post', completed: false}, ['0', '0'])
 const kept = fixture({games: [finalGame], slates: currentDay, picks: picked})
 await run(kept, [postponed])
 assert.equal(kept.state.games[0].result, 'home_win', 'A saved final survives an unclear feed')
 assert.ok(kept.incidents.some(call => call.args.p_key === 'result-review:game'))
 // Delayed correction: a different definitive final is written, so the
 // result-correction trigger (migration 027, exercised below) sees it.
 const corrected = fixture({games: [finalGame], slates: currentDay, picks: picked})
 await run(corrected, [game('event', ['A', '1'], ['B', '2'], FINAL, ['70', '72'])])
 assert.equal(corrected.state.games[0].result, 'away_win', 'A corrected upstream final reaches the database')
 const legacyReview = fixture({games: [finalGame], slates: currentDay, picks: picked, legacy: true})
 process.env.TOURNAMENT_RELIABILITY_ENABLED = 'false'
 await run(legacyReview, [postponed])
 process.env.TOURNAMENT_RELIABILITY_ENABLED = 'true'
 assert.equal(legacyReview.state.games[0].result, 'home_win')
 assert.ok(legacyReview.state.audit_log.some(row => row.details?.key === 'result-review:game'), 'Legacy deployments record the review in the audit log')
 // Incident flooding: an unchanged unclear feed is raised once, a changed state once more.
 for (const legacy of [false, true]) {
  process.env.TOURNAMENT_RELIABILITY_ENABLED = String(!legacy)
  const flood = fixture({games: [finalGame], slates: currentDay, picks: picked, legacy})
  for (let i = 0; i < 100; i++) await run(flood, [postponed])
  const count = () => legacy ? flood.state.audit_log.filter(row => row.details?.key === 'result-review:game').length : flood.state.incidents.find(row => row.key === 'result-review:game')?.occurrences
  assert.equal(count(), 1, `100 unchanged syncs raise one ${legacy ? 'audit row' : 'occurrence'}`)
  const suspended = game('event', ['A', '1'], ['B', '2'], {name: 'STATUS_SUSPENDED', state: 'in', completed: false}, ['30', '28'])
  for (let i = 0; i < 3; i++) await run(flood, [suspended])
  assert.equal(count(), 2, 'A changed feed state raises one more')
  const message = legacy ? flood.state.audit_log.at(-1).message : flood.state.incidents[0].impact
  assert.match(message, /STATUS_SUSPENDED/, 'The message says what was observed')
 }
 // F-06: ESPN calls a never-graded game final but the score cannot be trusted.
 for (const legacy of [false, true]) {
  process.env.TOURNAMENT_RELIABILITY_ENABLED = String(!legacy)
  const pendingGame = {...current, result: 'pending'}
  const tied = game('event', ['A', '1'], ['B', '2'], FINAL, ['70', '70'])
  const untrusted = fixture({games: [pendingGame], slates: currentDay, picks: picked, legacy})
  for (let i = 0; i < 5; i++) await run(untrusted, [tied])
  assert.equal(untrusted.state.games[0].result, 'pending', 'An untrusted final is not graded')
  if (legacy) {
   const rows = untrusted.state.audit_log.filter(row => row.details?.key === 'result-review:game')
   assert.equal(rows.length, 1); assert.match(rows[0].message, /final but the result could not be trusted/)
  } else {
   assert.equal(untrusted.state.incidents.length, 1)
   assert.equal(untrusted.state.incidents[0].occurrences, 1)
   assert.match(untrusted.state.incidents[0].impact, /final but the result could not be trusted/)
  }
  const clean = fixture({games: [pendingGame], slates: currentDay, picks: picked, legacy})
  await run(clean, [game('event', ['A', '1'], ['B', '2'], FINAL, ['70', '60'])])
  assert.equal(clean.state.incidents.length + clean.state.audit_log.length, 0, 'A clean final raises nothing')
 }
 process.env.TOURNAMENT_RELIABILITY_ENABLED = 'true'
 console.log('PASS result safety: ambiguous abbreviations stay pending with an incident, saved finals survive unclear feeds, corrections are written')
 console.log('PASS schedule sync: wrong/mixed/invalid date fail closed, Central late tip, TBD placeholder, paged picked move, legacy audit, concurrent guard skip, directory failure and incomplete-feed preservation')
} finally {
 if (oldFlag === undefined) delete process.env.TOURNAMENT_RELIABILITY_ENABLED; else process.env.TOURNAMENT_RELIABILITY_ENABLED = oldFlag
 if (oldAutomation === undefined) delete process.env.AUTOMATION_V2_ENABLED; else process.env.AUTOMATION_V2_ENABLED = oldAutomation
}

const db = new PGlite()
await db.exec('create role anon;create role authenticated;create role service_role;create role authenticator;')
for (const file of (await readdir('supabase/migrations')).filter(file => file.endsWith('.sql')).sort()) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
await db.exec(await readFile('supabase/migrations/028_schedule_identity_guard.sql', 'utf8'))
const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0]
for (const schema of ['public', 'sandbox']) {
 await db.exec(`set search_path=${schema},pg_catalog;
  update pools set season_year=2099,competition_mode='regular-season',pick_frequency='every-game-day';
  insert into slates(id,slate_number,slate_date,season_year,is_active,locks_at) values
   ('00000000-0000-4000-8000-000000000001',1,'2099-03-19',2099,true,'2099-03-19T18:00:00Z'),
   ('00000000-0000-4000-8000-000000000002',2,'2099-03-20',2099,false,'2099-03-20T18:00:00Z');
  insert into games(espn_event_id,slate_id,home_team,away_team,tip_time) values('move','00000000-0000-4000-8000-000000000002','C','D','2099-03-20T18:00:00Z');
  update games set slate_id='00000000-0000-4000-8000-000000000001' where espn_event_id='move';`)
 assert.equal(await scalar(`select jsonb_array_length(assignment_schedule) from slates where slate_number=2`), 0, 'Unpicked move removes OLD assignment snapshot entry')
 assert.equal(await scalar(`select jsonb_array_length(assignment_schedule) from slates where slate_number=1`), 1)
 await db.exec(`insert into players(full_name,email,pin_hash)values('Fixture','fixture@example.test','fixture');
  insert into picks(player_id,slate_id,team)select id,'00000000-0000-4000-8000-000000000001','C' from players;
  update games set home_team_id='stable-C',away_team_id='stable-D' where espn_event_id='move';`)
 const game = await scalar(`select to_jsonb(g) from games g where espn_event_id='move'`)
 for (const change of ["slate_id='00000000-0000-4000-8000-000000000002',result='away_win'", "home_team='OTHER'", "home_team_id='OTHER'", "espn_event_id='renamed'", "id=gen_random_uuid()"]) {
  assert.equal((await db.query(`update games set ${change} where espn_event_id='move' returning id`)).rows.length, 0)
  assert.deepEqual(await scalar(`select to_jsonb(g) from games g where espn_event_id='move'`), game)
 }
 assert.equal((await db.query(`delete from games where espn_event_id='move' returning id`)).rows.length, 0)
 assert.equal(await scalar(`select count(*)::int from incidents where key=$1 and status='open'`, [`schedule-change:${game.id}`]), 1)
 assert.equal(await scalar(`select occurrences from incidents where key=$1`, [`schedule-change:${game.id}`]), 6)
 assert.equal(await scalar(`select game_id from picks`), game.id)
 await db.exec(`update games set home_score=10,status_state='in' where espn_event_id='move'`)
 assert.equal(await scalar(`select home_score from games where espn_event_id='move'`), 10, 'Normal live score updates still work')
 assert.equal(await scalar(`select has_function_privilege('anon',$1,'EXECUTE')`, [`${schema}.guard_picked_schedule()`]), false)
 await db.exec(`insert into operation_runs(key,status,attempts,next_attempt_at) values
  ('recurring:results','review',8,now()+interval '1 hour'),('assignment:unsafe','review',8,now());`)
 assert.equal(await scalar(`select claim_operation('recurring:results')`), null)
 await db.exec(`update operation_runs set next_attempt_at=now() where key='recurring:results'`)
 assert.ok(await scalar(`select claim_operation('recurring:results')`), 'A feed job probes again after backoff')
 assert.equal(await scalar(`select claim_operation('recurring:results')`), null, 'A retry still has a single lease')
 assert.equal(await scalar(`select claim_operation('assignment:unsafe')`), null)
 await db.exec(`update slates set auto_assign_completed_at=now() where slate_number=1;
  insert into games(espn_event_id,slate_id,home_team,away_team,tip_time) values
  ('held','00000000-0000-4000-8000-000000000001','X','Y','2099-03-19T19:00:00Z');`)
 const activation = `select activate_ready_slate('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',array(select id from games where espn_event_id='held'),true)`
 await assert.rejects(db.query(activation), /Results incomplete/)
 await db.exec(`update games set result='home_win' where espn_event_id='move'`)
 await db.exec(`update slates set locks_at=now()-interval '1 hour' where slate_number=2`)
 await assert.rejects(db.query(activation), /already locked/)
 await db.exec(`update slates set locks_at='2099-03-20T18:00:00Z' where slate_number=2`)
 await db.query(activation)
 assert.equal(await scalar(`select slate_number from slates where is_active`), 2)
 // Delayed correction path (027): a changed final is audited, ungraded and raised.
 const corrected = await scalar(`select id from games where espn_event_id='move'`)
 await db.exec(`update games set graded_at=now() where id='${corrected}'; update games set result='away_win' where id='${corrected}'`)
 assert.equal(await scalar(`select graded_at from games where id=$1`, [corrected]), null, 'A correction clears graded_at for regrading')
 assert.equal(await scalar(`select count(*)::int from incidents where key=$1 and status='open'`, [`result-correction:${corrected}`]), 1)
 assert.equal(await scalar(`select count(*)::int from audit_log where event_type='result-corrected'`), 1)
 console.log(`PASS ${schema}: idempotent 028, unpicked move snapshots, legacy stable-ID fill, protected period/team/provider/game identity and delete, preserved outcome/linkage, live scores and restricted trigger ACL`)
}
await db.close()
