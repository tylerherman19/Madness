import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { untouchedDelay, UNTOUCHED_MS } from './visiblePolling.ts'

test('a page nobody is touching polls a third as often, but still wakes for a tip or a lock', () => {
  assert.equal(untouchedDelay(60_000, 0, true), 60_000)
  assert.equal(untouchedDelay(60_000, UNTOUCHED_MS + 1, true), 180_000)
  assert.equal(untouchedDelay(60_000, UNTOUCHED_MS + 1, false), 60_000)
})
