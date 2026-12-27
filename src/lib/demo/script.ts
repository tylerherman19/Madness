// The demo contest's tournament: made-up results for real schools, on the real
// 2027 calendar. Pure data and arithmetic, with no server or database code, so
// the builder script (scripts/demo/build.mjs) and the app read the same games.
//
// The demo opens on day four, Sunday March 21, with some games final, some in
// progress and some still to tip. Every score is a function of the demo clock:
// nothing has to run in the background for a game to move along.
import type { EspnEvent } from '../espn'
import type { TeamBrandDirectory } from '../teamBrand'

// id | abbreviation | full name | short name | color | second color (ESPN's own values)
const TEAMS = `
2006|AKR|Akron Zips|Akron|041e42|c5b783
333|ALA|Alabama Crimson Tide|Alabama|9e1b32|ffffff
2011|ALST|Alabama State Hornets|Alabama St|e9a900|0a0a0a
12|ARIZ|Arizona Wildcats|Arizona|cc0033|003366
8|ARK|Arkansas Razorbacks|Arkansas|a32136|ffffff
2|AUB|Auburn Tigers|Auburn|002b5c|f26522
239|BAY|Baylor Bears|Baylor|154734|ffb81c
2803|BRY|Bryant Bulldogs|Bryant|000000|9f8343
252|BYU|BYU Cougars|BYU|0047ba|002e5d
228|CLEM|Clemson Tigers|Clemson|f56600|ffffff
41|CONN|UConn Huskies|UConn|0c2340|a2aaad
156|CREI|Creighton Bluejays|Creighton|005ca9|6cadde
2181|DRKE|Drake Bulldogs|Drake|005596|bec0c2
150|DUKE|Duke Blue Devils|Duke|00539b|ffffff
57|FLA|Florida Gators|Florida|0021a5|fa4616
2253|GCU|Grand Canyon Lopes|Grand Canyon|522398|ffffff
2250|GONZ|Gonzaga Bulldogs|Gonzaga|041e42|c8102e
248|HOU|Houston Cougars|Houston|c8102e|ffffff
2272|HPU|High Point Panthers|High Point|330072|ffffff
356|ILL|Illinois Fighting Illini|Illinois|ff5f05|13294b
66|ISU|Iowa State Cyclones|Iowa State|ae192d|ffc72a
84|IU|Indiana Hoosiers|Indiana|970310|ffffff
2305|KU|Kansas Jayhawks|Kansas|0051ba|e8000d
2335|LIB|Liberty Flames|Liberty|0a254e|b72025
288|LIP|Lipscomb Bisons|Lipscomb|20366C|f6b734
97|LOU|Louisville Cardinals|Louisville|c9001f|ffffff
269|MARQ|Marquette Golden Eagles|Marquette|003366|ffcc00
235|MEM|Memphis Tigers|Memphis|004991|8e908f
130|MICH|Michigan Wolverines|Michigan|00274c|ffcb05
142|MIZ|Missouri Tigers|Missouri|f1b82d|000000
149|MONT|Montana Grizzlies|Montana|751D4A|666666
127|MSU|Michigan State Spartans|Michigan St|173f35|ffffff
2450|NORF|Norfolk State Spartans|Norfolk St|0c8968|fdb813
2437|OMA|Omaha Mavericks|Omaha|e3193e|474648
2483|ORE|Oregon Ducks|Oregon|00934b|fff41b
194|OSU|Ohio State Buckeyes|Ohio State|ba0c2f|a8adb4
201|OU|Oklahoma Sooners|Oklahoma|990000|ffffff
2509|PUR|Purdue Boilermakers|Purdue|ceb888|000000
2523|RMU|Robert Morris Colonials|Robert Morris|00214D|a21d2b
21|SDSU|San Diego State Aztecs|San Diego St|a6192e|000000
2599|SJU|St. John's Red Storm|St John's|d10000|101010
2608|SMC|Saint Mary's Gaels|Saint Mary's|d80024|003057
245|TA&M|Texas A&M Aggies|Texas A&M|500000|ffffff
2633|TENN|Tennessee Volunteers|Tennessee|ff8200|ffffff
251|TEX|Texas Longhorns|Texas|af5c37|ffffff
2649|TOL|Toledo Rockets|Toledo|0b2240|ffcd00
2653|TROY|Troy Trojans|Troy|862633|b1b1b1
2641|TTU|Texas Tech Red Raiders|Texas Tech|da291c|000000
300|UCI|UC Irvine Anteaters|UC Irvine|002B5C|fec52e
26|UCLA|UCLA Bruins|UCLA|2774ae|f2a900
28|UCSD|UC San Diego Tritons|UC San Diego|000000|ffcd00
61|UGA|Georgia Bulldogs|Georgia|ba0c2f|2c2a29
96|UK|Kentucky Wildcats|Kentucky|0033a0|ffffff
153|UNC|North Carolina Tar Heels|North Carolina|7bafd4|13294b
350|UNCW|UNC Wilmington Seahawks|UNC Wilmington|00665e|ffda00
167|UNM|New Mexico Lobos|New Mexico|ba0c2f|a7a8aa
328|USU|Utah State Aggies|Utah State|0f2439|ffffff
238|VAN|Vanderbilt Commodores|Vanderbilt|000000|cfae70
2670|VCU|VCU Rams|VCU|ffaf00|000000
2681|WAG|Wagner Seahawks|Wagner|00483A|ffffff
275|WIS|Wisconsin Badgers|Wisconsin|a00000|ffffff
2747|WOF|Wofford Terriers|Wofford|533B22|f0f0f0
43|YALE|Yale Bulldogs|Yale|004a81|286dc0
112358|LIU|Long Island University Sharks|Long Island|50c9f7|ffbf00
`

export interface DemoTeam { id: string; abbr: string; name: string; short: string; color: string; alt: string }
export const DEMO_TEAMS: Record<string, DemoTeam> = Object.fromEntries(TEAMS.trim().split('\n').map((line) => {
  const [id, abbr, name, short, color, alt] = line.split('|')
  return [abbr, { id, abbr, name, short, color, alt }]
}))
export const demoLogo = (team: DemoTeam) => `https://a.espncdn.com/i/teamlogos/ncaa/500/${team.id}.png`

export const DEMO_DIRECTORY: TeamBrandDirectory = Object.fromEntries(Object.values(DEMO_TEAMS).map((team) => [team.abbr, {
  abbreviation: team.abbr, name: team.name, shortName: team.short, logo: demoLogo(team),
  primary: `#${team.color}`, secondary: `#${team.alt}`,
}]))

export interface DemoGame {
  id: string // ESPN-style event id
  date: string // Central playing date
  tip: string // ISO UTC
  round: string
  region: string
  home: string
  away: string
  homeSeed: number
  awaySeed: number
  tv: string
  venue: string
  final: [home: number, away: number] | null // null: this game is never played in the demo
}

// Central daylight time all through the tournament.
const central = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-05:00`).toISOString()

// tip | region | home seed+team | away seed+team | score | TV
const DAYS: { date: string; round: string; venues: string[]; games: string }[] = [
  { date: '2027-03-18', round: '1st Round', venues: ['Bon Secours Wellness Arena', 'Ball Arena', 'Paycom Center', 'KeyBank Center'], games: `
11:15 | East | 8 CREI | 9 LOU | 68-74 | CBS
11:40 | South | 4 TA&M | 13 YALE | 63-66 | truTV
12:15 | West | 6 MIZ | 11 DRKE | 61-67 | TNT
12:40 | Midwest | 3 ISU | 14 TROY | 79-61 | TBS
13:45 | East | 1 DUKE | 16 NORF | 91-52 | CBS
14:10 | South | 5 MICH | 12 UCSD | 72-68 | truTV
14:45 | West | 3 TTU | 14 UNCW | 82-70 | TNT
15:10 | Midwest | 6 MARQ | 11 SDSU | 75-69 | TBS
17:50 | East | 5 ORE | 12 LIB | 70-73 | TNT
18:10 | South | 1 HOU | 16 ALST | 78-46 | CBS
18:25 | West | 7 KU | 10 ARK | 72-79 | TBS
18:35 | Midwest | 7 IU | 10 UNM | 66-71 | truTV
20:20 | East | 4 ARIZ | 13 AKR | 88-71 | TNT
20:40 | South | 8 GONZ | 9 UGA | 84-73 | CBS
20:55 | West | 2 SJU | 15 OMA | 83-58 | TBS
21:05 | Midwest | 2 MSU | 15 BRY | 87-62 | truTV` },
  { date: '2027-03-19', round: '1st Round', venues: ['Fiserv Forum', 'Lenovo Center', 'Rocket Arena', 'Climate Pledge Arena'], games: `
11:15 | Midwest | 8 BAY | 9 OSU | 71-75 | CBS
11:40 | East | 2 ALA | 15 RMU | 90-77 | truTV
12:15 | South | 3 UK | 14 LIP | 70-74 | TNT
12:40 | West | 5 MEM | 12 GCU | 70-78 | TBS
13:45 | Midwest | 1 AUB | 16 LIU | 83-60 | CBS
14:10 | East | 7 SMC | 10 VAN | 59-56 | truTV
14:45 | South | 6 ILL | 11 TEX | 86-73 | TNT
15:10 | West | 4 PUR | 13 HPU | 75-63 | TBS
17:50 | West | 1 FLA | 16 WAG | 95-59 | TNT
18:10 | East | 3 WIS | 14 MONT | 85-66 | CBS
18:25 | South | 2 TENN | 15 WOF | 77-62 | TBS
18:35 | Midwest | 5 CLEM | 12 UCI | 69-60 | truTV
20:20 | West | 8 CONN | 9 OU | 67-59 | TNT
20:40 | East | 6 BYU | 11 VCU | 80-71 | CBS
20:55 | South | 7 UCLA | 10 USU | 72-47 | TBS
21:05 | Midwest | 4 UNC | 13 TOL | 88-69 | truTV` },
  { date: '2027-03-20', round: '2nd Round', venues: ['Bon Secours Wellness Arena', 'Ball Arena', 'Paycom Center', 'KeyBank Center'], games: `
11:10 | East | 4 ARIZ | 12 LIB | 81-69 | CBS
13:40 | West | 2 SJU | 10 ARK | 66-75 | CBS
16:15 | South | 5 MICH | 13 YALE | 77-64 | CBS
17:10 | West | 3 TTU | 11 DRKE | 77-64 | TNT
18:10 | Midwest | 3 ISU | 6 MARQ | 72-76 | TBS
18:45 | East | 1 DUKE | 9 LOU | 82-70 | CBS
19:40 | South | 1 HOU | 8 GONZ | 74-68 | TNT
20:45 | Midwest | 2 MSU | 10 UNM | 71-63 | TBS` },
  { date: '2027-03-21', round: '2nd Round', venues: ['Fiserv Forum', 'Lenovo Center', 'Rocket Arena', 'Climate Pledge Arena'], games: `
11:10 | Midwest | 1 AUB | 9 OSU | 82-70 | CBS
13:40 | West | 1 FLA | 8 CONN | 75-77 | CBS
14:15 | South | 6 ILL | 14 LIP | 84-71 | TNT
15:20 | East | 2 ALA | 7 SMC | 80-76 | CBS
15:55 | West | 4 PUR | 12 GCU | 68-71 | TBS
16:35 | East | 3 WIS | 6 BYU | 89-91 | TNT
18:10 | South | 2 TENN | 7 UCLA | 67-58 | truTV
19:05 | Midwest | 4 UNC | 5 CLEM | 74-69 | TBS` },
  // Set by Saturday's results, so an entry whose Sunday team has already won
  // can make its next pick during the demo.
  { date: '2027-03-25', round: 'Sweet 16', venues: ['Prudential Center', 'Chase Center'], games: `
18:10 | East | 1 DUKE | 4 ARIZ | - | CBS
18:40 | West | 3 TTU | 10 ARK | - | TBS
20:40 | South | 1 HOU | 5 MICH | - | CBS
21:10 | Midwest | 2 MSU | 6 MARQ | - | TBS` },
]

export const DEMO_DAY = '2027-03-21'

const side = (text: string) => { const [seed, abbr] = text.split(' '); return { seed: Number(seed), abbr } }
export const DEMO_GAMES: DemoGame[] = DAYS.flatMap((day, d) => day.games.trim().split('\n').map((line, i) => {
  const [tip, region, home, away, score, tv] = line.split('|').map((part) => part.trim())
  const h = side(home), a = side(away)
  return {
    id: String(401900000 + d * 100 + i + 1), date: day.date, tip: central(day.date, tip), round: day.round, region,
    home: h.abbr, away: a.abbr, homeSeed: h.seed, awaySeed: a.seed, tv, venue: day.venues[i % day.venues.length],
    final: score === '-' ? null : score.split('-').map(Number) as [number, number],
  }
}))

// ------------------------------------------------------------- live scoring

const MINUTE = 60_000
// How a broadcast maps onto the clock: a 20-minute half takes about 55 real
// minutes with its stoppages, with 17 minutes at halftime.
const HALF_WALL = 55 * MINUTE
const BREAK_WALL = 17 * MINUTE
export const GAME_WALL = 2 * HALF_WALL + BREAK_WALL
const HALF_SECONDS = 1200

interface Play { at: number; side: 0 | 1; points: number }
const playsById = new Map<string, Play[]>()

function random(seed: number) {
  let state = seed >>> 0
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296 }
}

// Every basket of a game, in order, ending on exactly the scripted score. The
// same event id always gives the same game, so every server agrees.
function playsOf(game: DemoGame): Play[] {
  const known = playsById.get(game.id)
  if (known) return known
  const next = random(Number(game.id) * 7919)
  const baskets = ([0, 1] as const).flatMap((s) => {
    const out: { side: 0 | 1; points: number }[] = []
    let left = game.final![s]
    while (left > 0) {
      const roll = next()
      const points = Math.min(left, roll < 0.5 ? 2 : roll < 0.78 ? 3 : 1)
      out.push({ side: s, points })
      left -= points
    }
    return out
  })
  for (let i = baskets.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [baskets[i], baskets[j]] = [baskets[j], baskets[i]]
  }
  const step = (2 * HALF_SECONDS - 25) / baskets.length
  const plays = baskets.map((basket, i) => ({ ...basket, at: Math.round((i + 0.2 + next() * 0.8) * step) }))
  playsById.set(game.id, plays)
  return plays
}

export interface DemoGameState {
  state: 'pre' | 'in' | 'post'
  home: number
  away: number
  period: number
  clock: string
  detail: string
}

const tipLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function demoGameState(game: DemoGame, now: Date): DemoGameState {
  const elapsed = now.getTime() - Date.parse(game.tip)
  if (!game.final || elapsed < 0) {
    return { state: 'pre', home: 0, away: 0, period: 0, clock: '0:00', detail: `${tipLabel.format(new Date(game.tip)).replace(',', ' -')} EDT` }
  }
  if (elapsed >= GAME_WALL) return { state: 'post', home: game.final[0], away: game.final[1], period: 2, clock: '0:00', detail: 'Final' }
  const atBreak = elapsed >= HALF_WALL && elapsed < HALF_WALL + BREAK_WALL
  const second = elapsed >= HALF_WALL + BREAK_WALL
  const wall = second ? elapsed - HALF_WALL - BREAK_WALL : Math.min(elapsed, HALF_WALL)
  const played = Math.min(HALF_SECONDS, Math.floor(wall / HALF_WALL * HALF_SECONDS))
  const at = (second ? HALF_SECONDS : 0) + played
  let home = 0, away = 0
  for (const play of playsOf(game)) {
    if (play.at > at) break
    if (play.side === 0) home += play.points
    else away += play.points
  }
  const left = HALF_SECONDS - played
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return { state: 'in', home, away, period: second ? 2 : 1, clock, detail: atBreak ? 'Halftime' : `${clock} - ${second ? '2nd' : '1st'} Half` }
}

export const demoFinishedAt = (game: DemoGame) => new Date(Date.parse(game.tip) + GAME_WALL)

// The demo's scoreboard for one Central date, in ESPN's own shape, so the
// boards, the sync and the grading all run their normal code on it.
export function demoScoreboard(date: string, now: Date): EspnEvent[] {
  return DEMO_GAMES.filter((game) => game.date === date).map((game): EspnEvent => {
    const play = demoGameState(game, now)
    const type = play.state === 'pre' ? { name: 'STATUS_SCHEDULED', completed: false }
      : play.state === 'post' ? { name: 'STATUS_FINAL', completed: true }
        : { name: play.detail === 'Halftime' ? 'STATUS_HALFTIME' : 'STATUS_IN_PROGRESS', completed: false }
    const competitor = (homeAway: 'home' | 'away', abbr: string, seed: number, score: number, won: boolean) => {
      const team = DEMO_TEAMS[abbr]
      return {
        homeAway, curatedRank: { current: seed },
        ...(play.state === 'pre' ? {} : { score: String(score) }), ...(play.state === 'post' ? { winner: won } : {}),
        team: { id: team.id, abbreviation: abbr, displayName: team.name, shortDisplayName: team.short, logo: demoLogo(team), color: team.color, alternateColor: team.alt },
      }
    }
    return {
      id: game.id, date: game.tip, shortName: `${game.away} @ ${game.home}`,
      competitions: [{
        timeValid: true, neutralSite: true,
        status: { type: { ...type, state: play.state, detail: play.detail, shortDetail: play.detail }, displayClock: play.clock, period: play.period },
        competitors: [
          competitor('home', game.home, game.homeSeed, play.home, play.home > play.away),
          competitor('away', game.away, game.awaySeed, play.away, play.away > play.home),
        ],
        broadcasts: [{ names: [game.tv] }], venue: { fullName: game.venue },
        notes: [{ headline: `NCAA Men's Basketball Championship - ${game.region} Region - ${game.round}` }],
      }],
    }
  })
}
