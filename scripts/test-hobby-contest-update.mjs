import { strict as assert } from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const directory = new URL('../supabase/migrations/', import.meta.url)
const player = '00000000-0000-4000-8000-000000000001'
const slate = '00000000-0000-4000-8000-000000000002'
const before = '2099-01-01T17:59:59Z'
const atLock = '2099-01-01T18:00:00Z'
async function signal(now, schema = 'public') {
  const { rows } = await db.query(`select ${schema}.contest_update_signal($1::timestamptz) as value`, [now])
  return rows[0].value
}

try {
  await db.exec('create role anon; create role authenticated; create role service_role; create role authenticator;')
  for (const file of (await readdir(directory)).filter(file => file.endsWith('.sql') && file <= '045_contest_update_signal.sql').sort()) {
    await db.exec(await readFile(new URL(file, directory), 'utf8'))
  }
  await db.exec(`
    update public.pools set season_year = 2099, competition_mode = 'regular-season', starts_on = null where is_active;
    insert into public.players(id, full_name, email, pin_hash) values
      ('${player}', 'Contest fixture', 'contest-fixture@example.test', 'fixture');
    insert into public.slates(id, slate_number, slate_date, season_year, is_active, locks_at) values
      ('${slate}', 1, '2099-01-01', 2099, true, '${atLock}');
    insert into public.games(slate_id, espn_event_id, home_team, away_team, tip_time) values
      ('${slate}', 'test-contest-update', 'TEAM_A', 'TEAM_B', '${atLock}');
  `)
  const empty = await signal(before)
  assert.equal(new Date(empty.nextLock).toISOString(), new Date(atLock).toISOString())
  assert.equal(empty.busy, true)
  await db.exec(`
    insert into public.picks(player_id, slate_id, team) values ('${player}', '${slate}', 'TEAM_A');
  `)
  const submitted = await signal(before)
  assert.notEqual(submitted.boardVersion, empty.boardVersion)
  assert.equal(submitted.pickVersion, empty.pickVersion)
  await db.exec("update public.picks set team = 'TEAM_B'")
  assert.deepEqual(await signal(before), submitted, 'changing a hidden choice does not change the public signal')
  const locked = await signal(atLock)
  assert.notEqual(locked.boardVersion, submitted.boardVersion)
  assert.equal(locked.nextLock, null)
  await db.exec('update public.slates set result_checked_at = now()')
  assert.deepEqual(await signal(atLock), locked, 'bookkeeping writes do not invalidate the board')
  await db.exec("update public.games set result = 'home_win'")
  assert.notEqual((await signal(atLock)).boardVersion, locked.boardVersion)
  await db.exec('select public.set_madness_cpu_conserve(true)')
  assert.equal((await signal(before)).conserve, true)
  assert.equal((await signal(before, 'sandbox')).conserve, false)
  assert.equal((await signal(before, 'sandbox')).nextLock, null)
  const { rows: [privileges] } = await db.query(`
    select has_function_privilege('anon', 'public.contest_update_signal(timestamptz)', 'execute') as anon,
      has_function_privilege('authenticated', 'public.contest_update_signal(timestamptz)', 'execute') as authenticated,
      has_function_privilege('service_role', 'public.contest_update_signal(timestamptz)', 'execute') as service
  `)
  assert.deepEqual(privileges, { anon: false, authenticated: false, service: true })
  console.log('Contest update signal verified for private edits, lock, results, and CPU budget mode.')
} finally {
  await db.close()
}
