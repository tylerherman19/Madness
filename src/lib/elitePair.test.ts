import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pairRequest, sameTeams } from './elitePair.ts'

const games = [
  { slateId: 'sat', teams: ['A', 'B'] },
  { slateId: 'sun', teams: ['C', 'D'] },
]
const saved = [
  { id: '1', team: 'A', updatedAt: 't1' },
  { id: '2', team: 'C', updatedAt: 't2' },
]

test('a first pair names no saved picks', () => {
  assert.deepEqual(pairRequest(['C', 'D'], [], games), [
    { team: 'C', slate_id: 'sun', pick_id: null, expected: null },
    { team: 'D', slate_id: 'sun', pick_id: null, expected: null },
  ])
})

test('a kept team keeps its own pick and the new team replaces the other', () => {
  assert.deepEqual(pairRequest(['D', 'A'], saved, games), [
    { team: 'D', slate_id: 'sun', pick_id: '2', expected: 't2' },
    { team: 'A', slate_id: 'sat', pick_id: '1', expected: 't1' },
  ])
})

test('a team that left the schedule is refused', () => {
  assert.equal(pairRequest(['A', 'Z'], saved, games), null)
})

test('order does not matter when comparing pairs', () => {
  assert.ok(sameTeams(['A', 'C'], ['C', 'A']))
  assert.ok(!sameTeams(['A'], ['A', 'C']))
})
