import assert from 'node:assert/strict'
import test from 'node:test'
import { cellAt, packCell, packRow, unpackCell } from './gridWire.ts'

test('a hidden pick is packed without its team', () => {
  const cell = packCell(['DUKE'], false, 'pending')
  assert.equal(cell, 1)
  assert.ok(!JSON.stringify(packRow('Ann', false, [cell])).includes('DUKE'))
  assert.deepEqual(unpackCell(cell), { kind: 'hidden' })
})

test('revealed picks keep their teams and outcome', () => {
  for (const outcome of ['won', 'lost', 'pending'] as const) {
    assert.deepEqual(unpackCell(packCell(['DUKE', 'UNC'], true, outcome)), { kind: 'picks', outcome, teams: ['DUKE', 'UNC'] })
  }
})

test('trailing empty days are dropped and read back as no pick', () => {
  const row = packRow('Ann', true, [packCell(['A'], true, 'won'), 0, 1, 0, 0])
  assert.equal(row.length, 5)
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => unpackCell(cellAt(row, i)).kind), ['picks', 'none', 'hidden', 'none', 'none'])
})
