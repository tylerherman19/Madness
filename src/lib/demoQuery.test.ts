import assert from 'node:assert/strict'
import test from 'node:test'
import { readTable, type Tables } from './demo/query.ts'

const tables: Tables = {
  players: [
    { id: 'a', full_name: 'Ann O_Hara', email: 'ann@x.test', status: 'alive', out: null },
    { id: 'b', full_name: 'Bo Li', email: 'bo@y.test', status: 'eliminated', out: 3 },
    { id: 'c', full_name: 'Cy Fox', email: null, status: 'eliminated', out: 1 },
  ],
  picks: [
    { id: 1, player_id: 'a', team: 'DUKE', at: '2027-03-21T10:00:00+00:00' },
    { id: 2, player_id: 'b', team: 'TA&M', at: '2027-03-21T11:00:00+00:00' },
  ],
}
const read = (table: string, query: string) => readTable(table, new URLSearchParams(query), tables)
const ids = (table: string, query: string) => read(table, query).rows.map((row) => row.id)

test('filters match the way the database does', () => {
  assert.deepEqual(ids('players', 'status=eq.eliminated'), ['b', 'c'])
  assert.deepEqual(ids('players', 'id=in.(a,"c")'), ['a', 'c'])
  assert.deepEqual(ids('players', 'id=in.()'), [])
  assert.deepEqual(ids('players', 'out=is.null'), ['a'])
  assert.deepEqual(ids('players', 'out=not.is.null'), ['b', 'c'])
  assert.deepEqual(ids('players', 'email=not.like.%25@y.test'), ['a'], 'an empty cell matches no comparison')
  assert.deepEqual(ids('players', 'email=ilike.ANN@X.test'), ['a'])
  assert.deepEqual(ids('players', 'full_name=ilike.ann o\\_hara'), ['a'])
  assert.deepEqual(ids('players', 'full_name=ilike.bo\\_li'), [])
  assert.deepEqual(ids('picks', 'at=gt.2027-03-21T05:30:00-05:00'), [2], 'times are compared as times')
  assert.deepEqual(ids('players', 'or=(out.is.null,out.gt.2)'), ['a', 'b'])
  assert.throws(() => read('players', 'id=fts.x'))
})

test('order, pages, columns and joined entries', () => {
  assert.deepEqual(ids('players', 'order=out.asc'), ['c', 'b', 'a'])
  assert.deepEqual(ids('players', 'order=out.desc'), ['a', 'b', 'c'])
  const page = read('players', 'order=id.asc&offset=1&limit=1')
  assert.deepEqual([page.rows.length, page.from, page.total, page.rows[0].id], [1, 1, 3, 'b'])
  assert.deepEqual(read('picks', 'select=id, team, players(full_name)&id=eq.1').rows, [{ id: 1, team: 'DUKE', players: { full_name: 'Ann O_Hara' } }])
})
