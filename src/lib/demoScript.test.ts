import assert from 'node:assert/strict'
import test from 'node:test'
import { DEMO_DAY, DEMO_GAMES, DEMO_TEAMS, demoFinishedAt, demoGameState, demoScoreboard } from './demo/script.ts'

test('every scripted game ends on its final score and never counts backwards', () => {
  for (const game of DEMO_GAMES.filter((g) => g.final)) {
    let last = [0, 0]
    const end = demoFinishedAt(game).getTime()
    for (let at = Date.parse(game.tip); at < end; at += 60_000) {
      const play = demoGameState(game, new Date(at))
      assert.ok(play.home >= last[0] && play.away >= last[1], `${game.id} at ${new Date(at).toISOString()}`)
      last = [play.home, play.away]
    }
    const play = demoGameState(game, new Date(end))
    assert.deepEqual([play.state, play.home, play.away], ['post', ...game.final!])
    assert.notEqual(play.home, play.away)
  }
})

test('teams, seeds and event ids are consistent', () => {
  assert.equal(new Set(DEMO_GAMES.map((g) => g.id)).size, DEMO_GAMES.length)
  const seeds = new Map<string, number>()
  for (const game of DEMO_GAMES) for (const [team, seed] of [[game.home, game.homeSeed], [game.away, game.awaySeed]] as const) {
    assert.ok(DEMO_TEAMS[team], team)
    assert.equal(seeds.get(team) ?? seed, seed, team)
    seeds.set(team, seed)
  }
  assert.equal(seeds.size, 64)
})

test('the scoreboard shows only the day asked for', () => {
  const board = demoScoreboard(DEMO_DAY, new Date('2027-03-21T17:20:00-05:00'))
  assert.equal(board.length, DEMO_GAMES.filter((g) => g.date === DEMO_DAY).length)
})
