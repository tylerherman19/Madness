import 'server-only'
import { cookies } from 'next/headers'
import packed from './data.json'
import { DEMO_NOT_SAVED } from './mode'
import { readTable, type Row, type Tables } from './query'
import { DEMO_GAMES, demoFinishedAt, demoGameState } from './script'
import { demoTime } from './time'

// Everything the demo's pages would ask the database, answered from a file
// built ahead by scripts/demo/build.mjs. Nothing leaves the server.
//
// The file holds the contest as it stands at 5:20 PM and, for each game that
// ends in the three hours after that, what the contest's own grading changed.

interface Packed { shared: Row; columns: string[]; rows: unknown[][] }
interface Step { at: string; answers: Record<string, unknown>; players: Row[]; audit_log: Row[] }
const data = packed as unknown as { version: string; host: string; nextDay: string; tables: Record<string, Packed>; steps: Step[] }

const NEXT_PICK = 'demo_pick'
const NEXT_PICK_ID = 'de300000-0005-4000-8000-999999999999'

const unpack = ({ shared, columns, rows }: Packed): Row[] =>
  rows.map((row) => ({ ...shared, ...Object.fromEntries(columns.map((column, i) => [column, row[i]])) }))

const base: Tables = Object.fromEntries(Object.entries(data.tables).map(([name, table]) => [name, unpack(table)]))
{
  // The demo host signs in with the password whose hash the project is given.
  const hash = process.env.DEMO_ADMIN_PASSWORD_HASH
  base.players = base.players.map((player) => (player.id === data.host && hash ? { ...player, pin_hash: hash } : player))
  // Each pick's own history follows from the pick.
  const names = new Map(base.players.map((player) => [player.id, player.full_name]))
  const ref = (kind: number, i: number) => `de300000-000${kind}-4000-8000-${String(i + 1).padStart(12, '0')}`
  base.audit_log = [...base.audit_log, ...base.picks.map((pick, i): Row => ({
    id: ref(7, i), created_at: pick.created_at, event_type: pick.auto_assigned ? 'pick-auto-assigned' : 'pick-submitted',
    actor: pick.auto_assigned ? 'system' : 'player', player_id: pick.player_id, player_name: names.get(pick.player_id),
    message: `${names.get(pick.player_id)} picked ${pick.team}`, details: { pick_id: pick.id, slate_id: pick.slate_id, team: pick.team },
  }))]
  base.pick_revisions = base.picks.map((pick, i): Row => ({
    id: ref(8, i), pick_id: pick.id, player_id: pick.player_id, slate_id: pick.slate_id, version: 1, previous_team: null, team: pick.team,
    accepted_at: pick.created_at, actor: pick.auto_assigned ? 'system' : 'player', origin: pick.auto_assigned ? 'assignment' : 'player',
  }))
}

// The contest after the first `count` steps. There are only five.
const contests = new Map<number, Tables>()
function contestAt(count: number): Tables {
  let tables = contests.get(count)
  if (!tables) {
    const steps = data.steps.slice(0, count)
    const latest = new Map(steps.flatMap((step) => step.players).map((player) => [player.id, player]))
    const out = (player: Row) => ({ ...player, ...latest.get(player.id), pin_hash: player.pin_hash })
    tables = { ...base, players: base.players.map((player) => (latest.has(player.id) ? out(player) : player)), audit_log: [...base.audit_log, ...steps.flatMap((step) => step.audit_log)] }
    contests.set(count, tables)
  }
  return tables
}

const scripts = new Map(DEMO_GAMES.map((game) => [game.id, game]))
function gamesAt(now: number): Row[] {
  return base.games.map((row) => {
    const game = scripts.get(row.espn_event_id as string)!
    if (!game.final) return row
    const play = demoGameState(game, new Date(now))
    if (play.state === 'post' && row.result !== 'pending') return row
    return {
      ...row, status_state: play.state, period: play.period, display_clock: play.clock,
      home_score: play.state === 'pre' ? null : play.home, away_score: play.state === 'pre' ? null : play.away,
      ...(play.state === 'post' ? { result: play.home > play.away ? 'home_win' : 'away_win', graded_at: demoFinishedAt(game).toISOString() } : {}),
    }
  })
}

// A visitor's own pick for the next game day lives in their browser alone.
function nextPick(team: string, at: string): Row | null {
  const game = base.games.find((row) => row.slate_id === data.nextDay && (row.home_team === team || row.away_team === team))
  if (!game || base.picks.some((pick) => pick.player_id === data.host && pick.team === team)) return null
  const home = game.home_team === team
  return {
    id: NEXT_PICK_ID, player_id: data.host, slate_id: data.nextDay, team, seed: home ? game.home_seed : game.away_seed,
    team_id: home ? game.home_team_id : game.away_team_id, game_id: game.id, auto_assigned: false, submitted_by_admin: false,
    loss_excused: false, created_at: at, updated_at: at, version: 1,
  }
}

async function savedPick(): Promise<Row | null> {
  try {
    const [team, at] = ((await cookies()).get(NEXT_PICK)?.value ?? '').split('|')
    return team && Number.isFinite(Number(at)) ? nextPick(team, new Date(Number(at)).toISOString()) : null
  } catch {
    return null // a page being built for everyone has no visitor
  }
}

const NOT_SAVED = { code: 'DEMO', message: DEMO_NOT_SAVED, details: null, hint: null }

async function call(name: string, args: Row, step: Step, count: number, now: number): Promise<Response> {
  if (name in step.answers) return Response.json(step.answers[name])
  switch (name) {
    case 'contest_update_signal':
      return Response.json({ pickVersion: `${data.version}-${count}`, boardVersion: `${data.version}-${count}`, busy: true, nextLock: null, conserve: false })
    case 'madness_scheduler_health': return Response.json({ enabled: true, overdue: [] })
    case 'march_2027_elite_ready': return Response.json(false)
    case 'record_incident': return Response.json(null)
    case 'save_pick': {
      const at = new Date(now)
      const pick = args.p_player_id === data.host && args.p_slate_id === data.nextDay ? nextPick(String(args.p_team), at.toISOString()) : null
      if (!pick) return Response.json(NOT_SAVED, { status: 400 })
      ;(await cookies()).set(NEXT_PICK, `${pick.team}|${at.getTime()}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 86_400 })
      return Response.json({ pick, acceptedAt: pick.updated_at, version: 1, periodId: pick.slate_id, deadline: base.slates.find((slate) => slate.id === data.nextDay)?.locks_at, requestId: args.p_request_id })
    }
    // Anything else would change the contest. The rate limiter is one of these:
    // it falls back to counting on this server.
    default: return Response.json(NOT_SAVED, { status: 400 })
  }
}

export async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input)
  const headers = new Headers(init?.headers)
  const method = (init?.method ?? 'GET').toUpperCase()
  const [, name] = /\/rest\/v1\/(?:rpc\/)?(\w+)$/.exec(url.pathname) ?? []
  const now = demoTime(Date.now())
  const count = data.steps.filter((step) => Date.parse(step.at) <= now).length
  const contest = contestAt(count)
  if (url.pathname.includes('/rpc/')) return call(name, init?.body ? JSON.parse(String(init.body)) : {}, data.steps[count - 1], count, now)
  // Signing in and out keep a record; here it is simply let go.
  if (method !== 'GET' && method !== 'HEAD') {
    return name === 'audit_log' || name === 'revoked_sessions' ? new Response(null, { status: 201 }) : Response.json(NOT_SAVED, { status: 400 })
  }

  let rows = contest[name] ?? []
  if (name === 'games') rows = gamesAt(now)
  if (name === 'operation_runs') {
    const ran = new Date(now - 60_000).toISOString()
    rows = rows.map((row) => ({ ...row, last_success_at: ran, updated_at: ran }))
  }
  if (name === 'picks' && (url.searchParams.get('player_id') === `eq.${data.host}` || url.searchParams.get('id') === `eq.${NEXT_PICK_ID}`)) {
    const own = await savedPick()
    if (own) rows = [...rows, own]
  }
  const result = readTable(name, url.searchParams, { ...contest, [name]: rows })
  const counted = /count=/.test(headers.get('prefer') ?? '')
  const range = `${result.rows.length ? `${result.from}-${result.from + result.rows.length - 1}` : '*'}/${counted ? result.total : '*'}`
  if (method === 'HEAD') return new Response(null, { headers: { 'content-range': range } })
  if (headers.get('accept')?.includes('vnd.pgrst.object')) {
    return result.rows.length === 1 ? Response.json(result.rows[0])
      : Response.json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${result.rows.length} rows`, hint: null }, { status: 406 })
  }
  return Response.json(result.rows, { headers: { 'content-range': range } })
}
