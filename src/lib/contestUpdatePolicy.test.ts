import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { contestPollMs, PICK_COUNT_REFRESH_MS, refreshAgeMs, updateVersion, type ContestUpdate } from './contestUpdatePolicy.ts'
import { IDLE_POLL_MS, LIVE_POLL_MS, nextPollMs } from './livePolling.ts'

const now = Date.parse('2027-03-27T16:00:00Z')
const update: ContestUpdate = {
  boardVersion: 'board', pickVersion: 'pick', nextLock: null, busy: true, conserve: false,
}

test('optional contest polling slows down without delaying the known lock', () => {
  assert.equal(contestPollMs({ ...update, busy: false }, now), 300_000)
  assert.equal(contestPollMs(update, now), 60_000)
  assert.equal(contestPollMs({ ...update, conserve: true }, now), 120_000)
  assert.equal(contestPollMs({ ...update, conserve: true }, now, 'pick'), 60_000)
  assert.equal(contestPollMs({ ...update, conserve: true, nextLock: '2027-03-27T16:00:10Z' }, now), 11_000)
  assert.equal(updateVersion(update, 'pick'), 'pick')
  assert.equal(updateVersion(update, 'board'), 'board')
})

test('an unresolved old game does not keep a visible feed polling at live speed', () => {
  assert.equal(nextPollMs([{ state: 'pre', kickoff: '2027-03-26T16:00:00Z' }], false, now), IDLE_POLL_MS)
  assert.equal(nextPollMs([{ state: 'pre', kickoff: '2027-03-27T15:59:00Z' }], false, now), LIVE_POLL_MS)
})

test('a new count of picks in waits; any other contest change refreshes at once', () => {
  assert.equal(refreshAgeMs(update, { ...update, boardVersion: 'one more pick' }, true), PICK_COUNT_REFRESH_MS)
  assert.equal(refreshAgeMs(update, { ...update, boardVersion: 'x', pickVersion: 'a result' }, true), 1_000)
  assert.equal(refreshAgeMs(update, { ...update, boardVersion: 'an automatic pick' }, false), 1_000)
  assert.equal(refreshAgeMs(null, update, true), 1_000)
  assert.equal(refreshAgeMs(update, null, true), 1_000)
})
