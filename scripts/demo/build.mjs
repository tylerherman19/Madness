// Builds the demo contest's data, src/lib/demo/data.json. Nothing here
// connects to a hosted database.
//
//   npm run demo:build
//
// The contest is made on a local in-memory PostgreSQL with the real
// migrations, and the real grading function decides who is out after each of
// Sunday's games, so the demo can only show states the contest can reach. The
// file holds the starting point and what each finished game changed.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { DEMO_DAY, DEMO_GAMES, DEMO_TEAMS, demoFinishedAt, demoGameState, demoLogo } from '../../src/lib/demo/script.ts'
import { DEMO_LOOP_MS, DEMO_OPENS } from '../../src/lib/demo/time.ts'
import { DEMO_ADMIN_EMAIL } from '../../src/lib/demo/mode.ts'

const ENTRIES = 500
const HOST_PICKS = ['GONZ', 'UCLA', 'MICH', 'ILL'] // still alive, and free to pick Thursday
const FILE = new URL('../../src/lib/demo/data.json', import.meta.url)

// Short, readable ids: a kind, then a number.
const KINDS = { pool: 1, slate: 2, game: 3, player: 4, pick: 5, operation: 6, rule: 9 }
const uuid = (kind, n) => `de300000-000${KINDS[kind]}-4000-8000-${String(n).padStart(12, '0')}`
let state = 20270321
const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296 }

const FIRST = 'Aaron Abby Adam Aisha Alex Alicia Amir Andre Angela Anna Ben Beth Brandon Brianna Caleb Carla Carlos Casey Chloe Chris Claire Cody Dana Daniel Darius Dave Denise Derek Diego Elena Eli Emily Eric Erin Evan Fatima Felix Gabe Grace Greg Hannah Heidi Henry Ian Isaac Jada Jake James Jasmine Jen Jesse Joanna Joel Jordan Julia Kara Keith Kelly Kevin Kim Kyle Laura Leah Leo Liam Linda Lucas Luis Maggie Marcus Maria Mark Matt Maya Megan Mike Molly Nate Nick Nina Noah Olivia Omar Owen Paige Pat Paul Priya Quinn Rachel Raj Rob Rosa Ryan Sam Sara Scott Sean Sofia Steve Tara Tess Theo Tim Tina Tom Tori Troy Victor Wes Will Zach Zoe'.split(' ')
const LAST = 'Abbott Alvarez Anderson Bailey Barnes Becker Bennett Bishop Boone Bowen Brady Brooks Burke Callahan Campbell Carter Castillo Chen Clark Cole Collins Cooper Cruz Dalton Davis Delgado Dixon Doyle Duncan Ellis Erickson Fischer Fleming Flores Foster Fox Garcia Gibson Graham Grant Greene Hansen Harper Hayes Hill Hoffman Holt Howard Hughes Ingram Jensen Johnson Jordan Keller Kennedy Khan Kim Klein Lambert Larson Lee Lopez Lynch Marsh Mason Mendez Meyer Miller Moore Morgan Murphy Nash Nelson Nguyen Novak Olson Ortiz Owens Park Patel Perez Peterson Porter Price Quinn Ramirez Reed Reyes Rhodes Rivera Rogers Ross Russo Sanders Schmidt Shah Sharp Silva Snyder Stone Sullivan Swanson Torres Tran Vance Vargas Wagner Walsh Ward Watts Weber West Wong Young'.split(' ')
const APPEAL = { 1: 5, 2: 8, 3: 10, 4: 9, 5: 7, 6: 6, 7: 4.5, 8: 3.5, 9: 2.5, 10: 1.5, 11: 1, 12: 0.8, 13: 0.3, 14: 0.12, 15: 0.05, 16: 0.02 }

const iso = (at) => new Date(at).toISOString()

export async function buildDemo() {
  state = 20270321
  const db = new PGlite({ parsers: { 1082: (v) => v } })
  await db.exec("set timezone='UTC';create role anon;create role authenticated;create role service_role;create role authenticator;")
  for (const file of (await readdir('supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
  }

  const dates = [...new Set(DEMO_GAMES.map((g) => g.date))]
  const played = dates.filter((date) => date <= DEMO_DAY)
  const gamesOn = (date) => DEMO_GAMES.filter((g) => g.date === date)
  const lockOf = (date) => gamesOn(date).map((g) => g.tip).sort()[0]
  const slateId = (date) => uuid('slate', dates.indexOf(date) + 1)
  const gameId = (game) => uuid('game', DEMO_GAMES.indexOf(game) + 1)

  // --------------------------------------------------------------- entries
  const names = new Set()
  while (names.size < ENTRIES - 1) names.add(`${FIRST[Math.floor(rand() * FIRST.length)]} ${LAST[Math.floor(rand() * LAST.length)]}`)
  const players = [...names].map((name, i) => ({
    id: uuid('player', i + 1), full_name: name, email: `${name.toLowerCase().replace(' ', '.')}@demo.example.com`,
    phone: `555-01${String(i % 100).padStart(2, '0')}`, venmo_handle: `@${name.replace(' ', '-')}`,
    // Nobody signs in as these entries: this is not a hash of anything. The
    // host's comes from the demo project's settings (src/lib/demo/database.ts).
    paid: rand() > 0.04, pin_hash: 'none', created_at: iso(Date.parse('2027-03-02T14:00:00Z') + rand() * 15 * 864e5),
  }))
  const host = { id: uuid('player', ENTRIES), full_name: 'Demo Host', email: DEMO_ADMIN_EMAIL, phone: '555-0100', venmo_handle: '@demo-host', paid: true, pin_hash: 'none', created_at: '2027-03-01T15:00:00Z' }
  players.push(host)

  // ----------------------------------------------------------------- picks
  const picks = []
  for (const player of players) {
    const used = new Set()
    for (const date of played) {
      const options = gamesOn(date).flatMap((g) => [
        { game: g, team: g.home, seed: g.homeSeed, other: g.awaySeed }, { game: g, team: g.away, seed: g.awaySeed, other: g.homeSeed },
      ]).filter((o) => !used.has(o.team))
      const auto = player !== host && rand() < 0.03
      let choice
      if (player === host) choice = options.find((o) => o.team === HOST_PICKS[played.indexOf(date)])
      else if (auto) choice = options.toSorted((a, b) => a.seed - b.seed || a.team.localeCompare(b.team))[0]
      else {
        const weights = options.map((o) => APPEAL[o.seed] * (o.seed > o.other ? 0.3 : 1))
        let roll = rand() * weights.reduce((a, b) => a + b, 0)
        choice = options.find((o, i) => (roll -= weights[i]) <= 0) ?? options[0]
      }
      used.add(choice.team)
      const lock = Date.parse(lockOf(date))
      const at = iso(auto ? lock + 60_000 : lock - (20 + rand() ** 2 * 900) * 60_000)
      picks.push({
        id: uuid('pick', picks.length + 1), player_id: player.id, slate_id: slateId(date), team: choice.team, seed: choice.seed,
        auto_assigned: auto, submitted_by_admin: false, created_at: at, updated_at: at, loss_excused: false,
        team_id: DEMO_TEAMS[choice.team].id, game_id: gameId(choice.game), version: 1,
      })
      const { game } = choice
      if ((game.final[0] > game.final[1] ? game.home : game.away) !== choice.team) break // out: no more picks
    }
  }

  const slates = dates.map((date, i) => ({
    id: slateId(date), slate_number: i + 1, slate_date: date, season_year: 2027, is_active: date === DEMO_DAY,
    locks_at: lockOf(date), created_at: '2027-03-15T12:00:00Z', synced_at: iso(DEMO_OPENS),
    auto_assign_completed_at: date <= DEMO_DAY ? iso(Date.parse(lockOf(date)) + 90_000) : null,
    assignment_schedule: gamesOn(date).toSorted((a, b) => b.tip.localeCompare(a.tip)).map((g) => ({
      id: gameId(g), slate_id: slateId(date), home_team: g.home, away_team: g.away, home_seed: g.homeSeed,
      away_seed: g.awaySeed, round_label: g.round, tip_time: g.tip, time_tbd: false,
    })),
  }))
  const gameRow = (g, now) => {
    const play = demoGameState(g, new Date(now))
    return {
      id: gameId(g), slate_id: slateId(g.date), espn_event_id: g.id, home_team: g.home, away_team: g.away,
      home_seed: g.homeSeed, away_seed: g.awaySeed, tip_time: g.tip, round_label: g.round, region: g.region, venue: g.venue, tv: g.tv,
      status_state: play.state, period: play.period, display_clock: play.clock,
      home_score: play.state === 'pre' ? null : play.home, away_score: play.state === 'pre' ? null : play.away,
      result: play.state === 'post' ? (play.home > play.away ? 'home_win' : 'away_win') : 'pending', created_at: '2027-03-15T12:00:00Z', time_tbd: false,
      home_team_id: DEMO_TEAMS[g.home].id, away_team_id: DEMO_TEAMS[g.away].id, result_version: 1, result_source: 'espn',
    }
  }
  const teams = Object.values(DEMO_TEAMS).map((t) => ({ abbr: t.abbr, display_name: t.name, short_name: t.short, logo: demoLogo(t), espn_id: t.id, updated_at: '2027-03-15T12:00:00Z' }))
  const pool = {
    id: uuid('pool', 1), name: 'Pick and Pray', competition_mode: 'march-madness', status: 'live', season_year: 2027,
    pick_frequency: 'every-game-day', pick_deadline_rule: 'first-tip', team_reuse_rule: 'once-per-pool', auto_pick_behavior: 'highest-seed',
    tiebreaker: 'seed-total', starts_on: dates[0], is_active: true, created_at: '2027-03-01T12:00:00Z', updated_at: '2027-03-18T12:00:00Z',
  }

  // Everything goes in the sandbox schema, whose functions run on a clock that
  // can be set to the demo's own time.
  const quietly = async (work) => {
    await db.exec('set session_replication_role=replica')
    try { await work() } finally { await db.exec('set session_replication_role=origin') }
  }
  const insert = async (table, rows) => {
    const columns = Object.keys(rows[0]).join(',')
    await db.query(`insert into sandbox.${table}(${columns}) select ${columns} from jsonb_populate_recordset(null::sandbox.${table}, $1::jsonb)`, [JSON.stringify(rows)])
  }
  await quietly(async () => {
    await db.exec('delete from sandbox.pools')
    await db.query('update sandbox.delivery_settings set changed_at=$1', ['2027-03-01T12:00:00Z'])
    await insert('pools', [pool]); await insert('rule_versions', [{ id: uuid('rule', 1), configuration: pool, frozen_at: picks.map((p) => p.created_at).sort()[0], actor: 'system', reason: 'First accepted pick' }]); await insert('teams', teams); await insert('slates', slates)
    await insert('games', DEMO_GAMES.map((g) => gameRow(g, DEMO_OPENS)))
    await insert('players', players.map((p) => ({ ...p, status: 'alive', notifications_enabled: true })))
    await insert('picks', picks)
    await insert('operation_runs', ['schedule', 'results', 'grading', 'assignment', 'advance', 'reminders', 'campaigns', 'delivery', 'integrity', 'retention']
      .map((kind, i) => ({ key: `recurring:${kind}`, attempts: 0, next_attempt_at: iso(DEMO_OPENS), last_success_at: iso(DEMO_OPENS), status: 'pending', updated_at: iso(DEMO_OPENS), progress: {}, correlation_id: uuid('operation', i + 1) })))
  })

  const grade = async (games) => {
    for (const date of new Set(games.map((g) => g.date))) {
      const final = DEMO_GAMES.filter((g) => g.date === date && games.includes(g)).map(gameId)
      await db.query('select sandbox.regrade_slate($1::uuid,$2::uuid[])', [slateId(date), final])
    }
    // The history a real contest would have, at the times it happened.
    await quietly(async () => {
      for (const g of games) {
        const at = iso(demoFinishedAt(g).getTime() + 60_000)
        await db.query('update sandbox.games set graded_at=$2::timestamptz where id=$1 and graded_at is not null', [gameId(g), at])
        await db.query(`update sandbox.audit_log set created_at=$2::timestamptz, id=md5(event_type||player_id::text)::uuid
          where event_type='player-eliminated' and details->>'pick_id' in (select id::text from sandbox.picks where game_id=$1::uuid)`, [gameId(g), at])
      }
    })
  }
  const setClock = (now) => db.query('update sandbox.clock set simulated_now=$1', [iso(now)])
  const read = async (table) => (await db.query(`select to_jsonb(t) as row from sandbox.${table} t order by 1`)).rows.map(({ row }) => row)
  // What the pages ask the database's own functions, as they answer now.
  const answers = async () => Object.fromEntries(await Promise.all(['contest_counts', 'contest_state', 'active_pick_requirement', 'results_attention']
    .map(async (name) => [name, (await db.query(`select sandbox.${name}() as value`)).rows[0].value])))

  const finished = (now) => DEMO_GAMES.filter((g) => g.final && demoFinishedAt(g).getTime() <= now)
  await setClock(DEMO_OPENS)
  await grade(finished(DEMO_OPENS))

  // Values that are the same in every row are written once.
  const pack = (rows) => {
    if (rows.length === 0) return { shared: {}, columns: [], rows: [] }
    const same = rows.length < 2 ? [] : Object.keys(rows[0]).filter((key) => rows.every((row) => JSON.stringify(row[key]) === JSON.stringify(rows[0][key])))
    const columns = Object.keys(rows[0]).filter((key) => !same.includes(key))
    return { shared: Object.fromEntries(same.map((key) => [key, rows[0][key]])), columns, rows: rows.map((row) => columns.map((key) => row[key])) }
  }
  const tables = {}
  for (const table of ['pools', 'teams', 'slates', 'games', 'players', 'picks', 'audit_log', 'operation_runs', 'delivery_settings', 'rule_versions']) tables[table] = pack(await read(table))

  // Then each Sunday game that ends while the demo plays, in order.
  const steps = [{ at: iso(DEMO_OPENS), answers: await answers(), players: [], audit_log: [] }]
  const rest = DEMO_GAMES.filter((g) => g.final && demoFinishedAt(g).getTime() > DEMO_OPENS && demoFinishedAt(g).getTime() < DEMO_OPENS + DEMO_LOOP_MS)
    .toSorted((a, b) => demoFinishedAt(a) - demoFinishedAt(b))
  for (const game of rest) {
    const now = demoFinishedAt(game).getTime()
    const [players0, audit0] = await Promise.all([read('players'), read('audit_log')])
    const before = new Map([...players0, ...audit0].map((row) => [row.id, JSON.stringify(row)]))
    await setClock(now)
    const row = gameRow(game, now)
    await quietly(() => db.query(`update sandbox.games set status_state=$2, period=$3, display_clock=$4, home_score=$5, away_score=$6, result=$7 where id=$1`,
      [row.id, row.status_state, row.period, row.display_clock, row.home_score, row.away_score, row.result]))
    await grade([game])
    const changed = async (table) => (await read(table)).filter((r) => before.get(r.id) !== JSON.stringify(r))
    steps.push({ at: iso(now), answers: await answers(), players: await changed('players'), audit_log: await changed('audit_log') })
  }
  await db.close()
  const data = { host: host.id, day: slateId(DEMO_DAY), nextDay: slateId(dates.at(-1)), tables, steps }
  return { version: createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 8), ...data }
}

export const demoJson = (data) => `${JSON.stringify(data)}\n`

if (process.argv[1]?.endsWith('scripts/demo/build.mjs')) {
  const text = demoJson(await buildDemo())
  await writeFile(FILE, text)
  console.log(`src/lib/demo/data.json ${(text.length / 1024).toFixed(0)} KB`)
}
