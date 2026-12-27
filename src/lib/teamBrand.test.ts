import assert from 'node:assert/strict'
import { test } from 'node:test'
import { logoAt } from './teamBrand.ts'

test('ESPN logos are asked for at the size they are drawn; anything else is left alone', () => {
  const duke = 'https://a.espncdn.com/i/teamlogos/ncaa/500/150.png'
  assert.equal(logoAt(duke, 18), 'https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa/500/150.png&w=80&h=80')
  assert.equal(logoAt(duke, 48), 'https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa/500/150.png&w=144&h=144')
  for (const other of ['https://a.espncdn.com/other/150.png', 'https://example.com/i/teamlogos/ncaa/500/150.png', '/local.png']) assert.equal(logoAt(other, 18), other)
})
