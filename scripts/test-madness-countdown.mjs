// Switching to March Madness before March (migration 051), on a throwaway database.
import { PGlite } from '@electric-sql/pglite'
import { readFile, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const db = new PGlite()
await db.exec('create role anon; create role authenticated; create role service_role; create role authenticator;')
const files = (await readdir('supabase/migrations')).filter(f => f.endsWith('.sql')).sort()
const apply = async f => db.exec(await readFile('supabase/migrations/' + f, 'utf8'))
for (const f of files) await apply(f)
await apply('051_madness_countdown.sql') // safe to run twice
const scalar = async sql => Object.values((await db.query(sql)).rows[0])[0]
const id = n => '52000000-0000-4000-8000-' + String(n).padStart(12, '0')
const active = () => scalar('select to_jsonb(p) from sandbox.pools p where is_active')
const toMode = async (mode, archive = false, day = null) =>
  scalar(`select sandbox.switch_madness_mode('${(await active()).id}','${mode}',${archive},${day ? `'${day}'` : 'null'},'fixture')`)
const clock = at => db.exec(`update sandbox.clock set simulated_now='${at}'`)
const join = n => db.exec(`insert into sandbox.players(id,full_name,email,pin_hash,paid) values('${id(n)}','Player ${n}','c${n}@example.test','x',true)`)
const count = table => scalar(`select count(*)::int from sandbox.${table}`)

await db.exec(`set session_replication_role=replica; delete from sandbox.picks;delete from sandbox.games;delete from sandbox.slates;delete from sandbox.players;
 update sandbox.pools set season_year=2027,competition_mode='regular-season',starts_on=null,status='live' where is_active;
 set session_replication_role=origin;
 insert into sandbox.slates(id,slate_date,slate_number,season_year,locks_at,is_active) values
  ('${id(100)}','2026-12-28',1,2027,'2026-12-28 17:00Z',true),('${id(118)}','2027-03-18',2,2027,'2027-03-18 16:15Z',false);
 insert into sandbox.games(slate_id,espn_event_id,home_team,away_team,tip_time) values('${id(100)}','dec','A','B','2026-12-28 17:00Z');`)
await clock('2026-12-27 16:00Z')
const regular = await active()
await join(1)

// The reported problem: a December switch goes through, and keeps entries.
assert.equal((await toMode('march-madness')).ok, true)
let pool = await active()
assert.deepEqual([pool.competition_mode, pool.status, pool.starts_on, pool.auto_pick_behavior], ['march-madness', 'upcoming', '2027-03-18', 'highest-seed'])
assert.equal(await count('players'), 1)
assert.equal(await count('slates where is_active'), 0)
await assert.rejects(toMode('march-madness'), /already in this mode/)
await join(2)
assert.equal(await scalar("select count(*)::int from sandbox.notification_outbox where kind='welcome'"), 1)
await assert.rejects(db.exec(`select sandbox.activate_slate('${id(100)}')`), /has not opened yet/)

// A sync that stores a day while nothing is active must not make it the active day.
await db.exec(`insert into sandbox.slates(id,slate_date,slate_number,season_year,is_active,locks_at) values('${id(127)}','2026-12-27',0,2027,true,'2026-12-27 15:00Z')`)
assert.equal(await count('slates where is_active'), 0)

// And back, to the same contest, on a day whose picks are still open.
await assert.rejects(toMode('regular-season'), /still open/)
await assert.rejects(toMode('regular-season', false, id(127)), /still open/)
assert.equal((await toMode('regular-season', false, id(100))).ok, true)
pool = await active()
assert.deepEqual([pool.id, pool.status, pool.season_year], [regular.id, 'live', 2027])
assert.equal(await count("pools where competition_mode='march-madness'"), 0)
assert.equal(await scalar('select id from sandbox.slates where is_active'), id(100))

// With picks in the contest nothing is touched until archiving is confirmed.
await db.exec(`insert into sandbox.picks(player_id,slate_id,team) values('${id(1)}','${id(100)}','A')`)
assert.deepEqual(await toMode('march-madness'), { ok: false, entries: 2, picks: 1 })
assert.equal((await active()).id, regular.id)
assert.equal(await count('slates where is_active'), 1)
const switched = await toMode('march-madness', true)
assert.equal(await scalar(`select jsonb_array_length(snapshot->'picks') from sandbox.contest_archives where id='${switched.archive_id}'`), 1)
assert.deepEqual([await count('players'), await count('picks')], [0, 0])

// The countdown ends only when all 16 opening games are verified.
await join(3)
await clock('2027-03-18 02:00Z')
const open = () => scalar(`select sandbox.open_march_2027('${id(118)}','system')`)
assert.equal(await open(), false)
for (let i = 1; i <= 16; i++) await db.exec(`insert into sandbox.games
 (slate_id,espn_event_id,home_team,away_team,home_team_id,away_team_id,home_seed,away_seed,round_label,tip_time,time_tbd)
 values('${id(118)}','m${i}','H${i}','A${i}','h${i}','a${i}',${i},${17 - i},'1st Round','2027-03-18 16:15Z',${i === 16})`)
assert.equal(await open(), false, 'one tip time is still unknown')
await db.exec("update sandbox.games set time_tbd=false,away_team='TBD' where espn_event_id='m16'")
assert.equal(await open(), false, 'one team is still a placeholder')
await db.exec("update sandbox.games set away_team='A16' where espn_event_id='m16'")
await db.exec('begin')
await clock('2027-03-18 16:15Z')
assert.equal(await open(), false, 'never opens after the first tip')
await assert.rejects(join(9), /registration has closed/)
await db.exec('rollback')
assert.equal(await open(), true)
assert.equal(await open(), false, 'opens once')
assert.equal((await active()).status, 'open')
assert.equal(await scalar('select slate_date::text from sandbox.slates where is_active'), '2027-03-18')
await db.exec(`insert into sandbox.picks(player_id,slate_id,team,seed) values('${id(3)}','${id(118)}','H1',1)`)
await join(4)
await assert.rejects(toMode('regular-season', false, id(100)), /already opened/)

// The live scheduler already runs the schedule job on March 17 and 18 for a waiting pool, and nothing before.
await db.exec(`set session_replication_role=replica; update public.pools set season_year=2027,competition_mode='march-madness',status='upcoming',starts_on='2027-03-18' where is_active; set session_replication_role=origin;`)
const due = async at => (await db.query(`select workload from public.madness_work_candidates('${at}')`)).rows.map(r => r.workload)
assert.deepEqual(await due('2027-01-15 18:00Z'), [])
assert.deepEqual(await due('2027-03-17 18:00Z'), ['schedule'])
assert.deepEqual(await due('2027-03-18 14:00Z'), ['schedule'])
assert.equal(await scalar("select public.madness_turnover_health('2027-01-15 18:00Z')"), null)

for (const f of ['switch_madness_mode(uuid,text,boolean,uuid,text)', 'open_march_2027(uuid,text)']) {
  assert.equal(await scalar(`select has_function_privilege('anon','public.${f}','EXECUTE')`), false)
  assert.equal(await scalar(`select has_function_privilege('service_role','public.${f}','EXECUTE')`), true)
}
console.log('PASS March countdown: switch and back, archive only when confirmed, sign-ups, automatic opening, scheduler and ACL')
await db.close()
