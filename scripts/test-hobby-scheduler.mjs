import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const scalar = async (sql, params) => Object.values((await db.query(sql, params)).rows[0] ?? {})[0]
const candidates = (at) => scalar('select array(select workload from public.madness_work_candidates($1) order by priority)', [at])
const slate = 'a9000000-0000-4000-8000-000000000001'
const saturday = 'a9000000-0000-4000-8000-000000000027'
const sunday = 'a9000000-0000-4000-8000-000000000028'
const marchPool = 'a9000000-0000-4000-8000-000000000099'

try {
  await db.exec('create role anon; create role authenticated; create role service_role; create role authenticator;')
  const migrations = (await readdir('supabase/migrations')).filter(name => name.endsWith('.sql')).sort()
  for (const name of migrations) await db.exec(await readFile(`supabase/migrations/${name}`, 'utf8'))

  assert.equal(await scalar('select enabled from public.madness_scheduler_state'), false)
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), null, 'disabled migration needs no hosted extensions')
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await scalar(`select has_function_privilege('${role}', 'public.madness_due_work()', 'execute')`), false)
    assert.equal(await scalar(`select has_function_privilege('${role}', 'public.madness_complete_grading(uuid,uuid)', 'execute')`), false)
  }
  assert.equal(await scalar(`select has_function_privilege('service_role', 'public.madness_due_work()', 'execute')`), true)
  assert.equal(await scalar(`select has_function_privilege('service_role', 'public.madness_dispatch_due_work()', 'execute')`), false)

  const regularPool = await scalar('select id from public.pools where is_active')
  await db.exec(`update public.pools set season_year=2026, competition_mode='regular-season', status='live', starts_on=null where is_active;
    insert into public.slates(id,slate_date,slate_number,season_year,locks_at,is_active)
    values('${slate}','2026-11-23',901,2026,'2026-11-23 20:00Z',true);
    insert into public.games(slate_id,espn_event_id,home_team,away_team,tip_time)
    values('${slate}','hobby-fixture','HOME','AWAY','2026-11-23 19:00Z');`)

  assert.ok(!(await candidates('2026-11-23T16:59:00Z')).includes('reminders'))
  assert.ok((await candidates('2026-11-23T17:00:00Z')).includes('reminders'), 'real tip beats a later stored lock')
  await db.exec(`insert into public.operation_runs(key,status,progress) values ('recurring:reminders','pending',
    public.active_pick_requirement() || '{"window":"2h"}'::jsonb);`)
  assert.ok(!(await candidates('2026-11-23T18:29:00Z')).includes('reminders'), 'one successful batch per reminder window')
  assert.ok((await candidates('2026-11-23T18:30:00Z')).includes('reminders'), 'the 30-minute reminder has its own window')

  const locked = await candidates('2026-11-23T19:00:00Z')
  assert.ok(!locked.includes('reminders'), 'expired reminders do not dispatch')
  assert.ok(locked.includes('assignment') && locked.includes('results'))
  assert.ok(!locked.includes('delivery'), 'record-only mode does not dispatch an email send')
  assert.ok(!(await candidates('2026-11-24T08:59:00Z')).includes('advance'))
  assert.ok((await candidates('2026-11-24T09:00:00Z')).includes('advance'), 'turnover starts at 3 a.m. Central')

  await db.exec(`insert into public.operation_runs(key,status,last_success_at) values
    ('recurring:results','pending','2026-11-24T09:00Z'),('recurring:schedule','pending','2026-11-24T09:00Z'),
    ('recurring:integrity','pending','2026-11-24T09:00Z');`)
  assert.ok(!(await candidates('2026-11-24T09:59:00Z')).includes('results'), 'very old unfinished results are retried hourly')
  assert.ok((await candidates('2026-11-24T10:00:00Z')).includes('results'), 'unfinished results survive a missed run')
  await db.exec('update public.madness_scheduler_state set conserve=true')
  assert.ok(!(await candidates('2026-11-24T10:00:00Z')).includes('schedule'), 'conserve slows off-hours schedule sync')
  assert.ok((await candidates('2026-11-23T19:00:00Z')).includes('assignment'), 'conserve preserves deadline work')
  await db.exec('update public.madness_scheduler_state set conserve=false')

  await db.exec(`update public.games set result='home_win' where espn_event_id='hobby-fixture'`)
  const revision = await scalar('select revision from public.madness_grading_queue()')
  assert.ok(revision, 'first final marks its slate for grading')
  await db.exec(`update public.games set result='home_win', display_clock='Final' where espn_event_id='hobby-fixture'`)
  assert.equal(await scalar('select revision from public.madness_grading_queue()'), revision, 'an identical result leaves the grading version unchanged')
  await db.exec(`update public.games set result='away_win' where espn_event_id='hobby-fixture'`)
  const corrected = await scalar('select revision from public.madness_grading_queue()')
  assert.notEqual(corrected, revision)
  assert.equal(await scalar('select public.madness_complete_grading($1,$2)', [slate, revision]), false, 'a racing correction survives acknowledgment')
  assert.equal(await scalar('select public.madness_complete_grading($1,$2)', [slate, corrected]), true)
  assert.equal(await scalar('select count(*)::int from public.madness_grading_queue()'), 0)
  await db.exec(`update public.slates set auto_assign_completed_at=clock_timestamp() where id='${slate}'`)
  assert.equal(await scalar('select count(*)::int from public.madness_grading_queue()'), 1, 'after a late assignment, final games are graded again')

  await db.exec(`update public.games set tip_time='2026-11-24T04:30Z' where espn_event_id='hobby-fixture';
    update public.operation_runs set last_success_at='2026-11-24T05:58Z' where key='recurring:results';`)
  assert.ok(!(await candidates('2026-11-24T06:02:59Z')).includes('results'), 'post-final checks use a five-minute cadence')
  assert.ok((await candidates('2026-11-24T06:03:00Z')).includes('results'), 'all-final active slates remain eligible for corrections after Central midnight')
  assert.ok(!(await candidates('2026-11-24T12:30:00Z')).includes('results'), 'the post-final correction window expires eight hours after tip')

  await db.exec(`update public.slates set is_active=false where id='${slate}';
    update public.pools set is_active=false where is_active;
    insert into public.pools(id, status, season_year, starts_on, competition_mode, auto_pick_behavior, is_active)
    values('${marchPool}','upcoming',2027,'2027-03-18','march-madness','highest-seed',true);`)
  assert.deepEqual(await candidates('2027-03-01T19:00:00Z'), [])
  assert.deepEqual(await candidates('2027-03-17T19:00:00Z'), ['schedule'], 'opening games can be imported one day before an upcoming contest starts')
  await db.exec(`update public.pools set status='live' where is_active;
    insert into public.slates(id,slate_date,slate_number,season_year,locks_at) values
      ('${saturday}','2027-03-27',927,2027,'2027-03-27T17:00Z'),
      ('${sunday}','2027-03-28',928,2027,'2027-03-28T17:00Z');
    insert into public.games(slate_id,espn_event_id,home_team,away_team,tip_time,round_label) values
      ('${saturday}','hobby-sat','SAT-H','SAT-A','2027-03-27T17:00Z','Elite 8'),
      ('${sunday}','hobby-sun','SUN-H','SUN-A','2027-03-28T17:00Z','Elite 8');
    update public.slates set is_active=true where id='${sunday}';`)
  assert.ok(!(await candidates('2027-03-28T16:45:00Z')).includes('reminders'), 'Sunday cannot reopen Saturday’s shared Elite Eight deadline')
  assert.ok((await candidates('2027-03-28T16:45:00Z')).includes('assignment'), 'the Sunday slate remains eligible for post-lock assignment')

  // Mock the hosted extension boundary. No network or production secrets.
  await db.exec(`create schema net; create schema vault;
    create table net._http_response(id bigint primary key, status_code integer, timed_out boolean);
    create table vault.decrypted_secrets(name text, decrypted_secret text);
    insert into vault.decrypted_secrets values ('madness_base_url','https://madness-cyan.vercel.app'),
      ('madness_cron_secret','mock-authorization-only');
    create table net.requests(id bigint generated always as identity, path text);
    create function net.http_get(url text, headers jsonb, timeout_milliseconds integer) returns bigint
    language sql as $$ insert into net.requests(path) values(url) returning id $$;
    update public.madness_scheduler_state set enabled=true;
    update public.slates set is_active=false where id='${sunday}';
    update public.pools set status='upcoming' where is_active;`)
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), null)
  assert.equal(await scalar('select count(*)::int from net.requests'), 0, 'idle checks avoid Vercel')
  assert.ok(await scalar('select last_tick_at from public.madness_scheduler_state'), 'idle ticks are independently observable')

  await db.exec(`update public.pools set is_active=false where id='${marchPool}';
    update public.pools set is_active=true where id='${regularPool}';
    delete from public.operation_runs where key in('recurring:schedule','recurring:integrity');
    insert into public.operation_runs(key,status,lease_until) values('recurring:schedule','running',now()+interval '5 minutes');`)
  assert.ok(!(await scalar('select public.madness_due_work()')).includes('schedule'), 'a claimed workload cannot be dispatched again')
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), 1)
  assert.equal(await scalar('select path from net.requests'), 'https://madness-cyan.vercel.app/api/cron/worker?batch=1')
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), null, 'another tick cannot overlap a pending request')
  await db.exec('insert into net._http_response values (1,503,false)')
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), null, 'failure backs off before another Vercel call')
  assert.equal(await scalar('select failures from public.madness_scheduler_state'), 1)
  assert.equal(await scalar('select count(*)::int from net.requests'), 1)
  assert.ok(await scalar(`select due_since ? 'integrity' from public.madness_scheduler_state`))
  await db.exec("update public.madness_scheduler_state set retry_after=clock_timestamp()-interval '1 second'")
  assert.equal(await scalar('select public.madness_dispatch_due_work()'), 2, 'due work is retried after the bounded outage delay')
  await db.exec('insert into net._http_response values (2,200,false)')
  await scalar('select public.madness_dispatch_due_work()')
  assert.equal(await scalar('select failures from public.madness_scheduler_state'), 0)
  await db.exec(`update public.madness_scheduler_state
    set due_since=jsonb_build_object('results',now()-interval '12 minutes'), last_tick_at=now();
    update public.operation_runs set last_success_at=now()-interval '1 minute' where key='recurring:results';`)
  assert.deepEqual(await scalar(`select public.madness_scheduler_health()->'overdue'`), [],
    'results that are continuously due remain healthy while the worker makes progress')
  await db.exec(`update public.operation_runs set last_success_at=now()-interval '11 minutes' where key='recurring:results';`)
  assert.deepEqual(await scalar(`select public.madness_scheduler_health()->'overdue'`), ['worker-overdue:results'])
  assert.equal(await scalar(`select has_function_privilege('anon','public.madness_scheduler_health()','execute')`), false)
  await db.exec(`update public.slates set is_active=true where id='${slate}'`)
  const asOf = '2026-11-24T09:20:00Z'
  assert.equal(await scalar('select public.madness_turnover_health($1)', [asOf]), null, 'a regular season dark day is healthy')
  const nextSlate = 'a9000000-0000-4000-8000-000000000002'
  await db.exec(`insert into public.slates(id,slate_date,slate_number,season_year,locks_at)
    values('${nextSlate}','2026-11-24',902,2026,'2026-11-24 20:00Z');
    insert into public.games(slate_id,espn_event_id,home_team,away_team,tip_time)
    values('${nextSlate}','hobby-next-fixture','OTHER','NEXT','2026-11-24 20:00Z');
    insert into public.operation_runs(key,status,last_success_at,progress)
    values('recurring:advance','pending','2026-11-24 09:19Z','{"ok":true,"waiting":true}'::jsonb);`)
  assert.deepEqual(await scalar('select public.madness_turnover_health($1)', [asOf]),
    { problem: 'turnover-blocked', activeDate: '2026-11-23', expectedDate: '2026-11-24' })
  assert.equal(await scalar('select public.madness_turnover_health($1)', ['2026-11-24T09:14:59Z']), null)
  await db.exec(`update public.slates set is_active=false where id='${slate}';
    update public.slates set is_active=true where id='${nextSlate}';`)
  assert.equal(await scalar('select public.madness_turnover_health($1)', [asOf]), null, 'opening the expected day clears the alert')
  const launch = await scalar('select public.madness_launch_health($1)', [asOf])
  assert.equal(launch.entryMaintenanceReady, true)
  assert.equal(launch.gradingBackupReady, true)
  assert.equal(await scalar(`select has_function_privilege('anon','public.madness_launch_health(timestamptz)','execute')`), false)

  for (const schema of ['public', 'sandbox']) {
    const setup = `select ${schema}.import_player_for_setup('CSV Player', 'csv@example.test', '', '', false,
      'fixture-unused-password-hash', repeat('f', 64), clock_timestamp() + interval '1 hour', 'operator')`
    assert.equal(await scalar(setup), 'created')
    assert.equal(await scalar(setup), 'duplicate')
    const player = await scalar(`select id from ${schema}.players where email='csv@example.test'`)
    assert.equal(await scalar(`select ${schema}.consume_password_reset_link(repeat('f', 64), 'fixture-finished-password-hash')->>'status'`), 'ok')
    if (schema === 'public') {
      await db.query(`insert into public.picks(player_id,slate_id,team,submitted_by_admin) values($1,$2,'OTHER',true)`, [player, nextSlate])
      assert.equal(await scalar('select public.remove_unpicked_player($1,$2,$3)', [player, 'Test guard', 'operator']), 'has_picks')
      assert.equal(await scalar('select count(*)::int from public.picks where player_id=$1', [player]), 1)
    } else {
      assert.equal(await scalar('select sandbox.remove_unpicked_player($1,$2,$3)', [player, 'Test guard', 'operator']), 'deleted')
      assert.equal(await scalar("select count(*)::int from sandbox.audit_log where event_type='player-deleted' and player_id=$1", [player]), 1)
    }
  }
  console.log('PASS Hobby scheduler SQL: idle gating, reminders, locks, Elite Eight, post-final corrections, grading races, leases and outage recovery')
} finally {
  await db.close()
}
