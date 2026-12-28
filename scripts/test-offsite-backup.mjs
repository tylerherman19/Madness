import test from 'node:test'
import assert from 'node:assert/strict'
import { encryptBackup } from './backup.mjs'
import { pruneArchives, storeOffsite } from './offsite-backup.mjs'

const SECRET = 'fixture-only-backup-passphrase-123456789'
const SCHEMAS = ['public', 'sandbox']
const archives = Object.fromEntries(SCHEMAS.map(schema => [`${schema}.enc`, JSON.stringify(encryptBackup({ version: 2, schema, created_at: '2027-01-01T00:00:00Z', tables: { players: [] } }, SECRET))]))
const CONFIG = { repo: 'owner/backups', token: 'fixture-token', keys: [SECRET], runId: '42', now: new Date('2027-01-02T00:00:00Z'), files: { public: 'public.enc', sandbox: 'sandbox.enc' } }

// A stand-in for the few GitHub calls the script makes.
function github({ isPrivate = true, corrupt = false, releases = [] } = {}) {
 const stored = [], deleted = []
 const reply = body => ({ ok: true, status: 200, json: async () => body, text: async () => body })
 const request = async (url, options = {}) => {
  if (url === 'https://api.github.com/repos/owner/backups') return reply({ private: isPrivate })
  if (url.includes('/releases?per_page')) return reply(releases)
  if (options.method === 'DELETE') { deleted.push(url.split('/repos/owner/backups/')[1]); return reply({}) }
  if (url.endsWith('/releases')) return reply({ id: 7 })
  if (url.startsWith('https://uploads.github.com/')) { stored.push(options.body); return reply({ id: stored.length }) }
  const asset = /releases\/assets\/(\d+)$/.exec(url)
  if (asset) return reply(corrupt ? '{}' : stored[Number(asset[1]) - 1])
  throw new Error(`unexpected request ${url}`)
 }
 return { deps: { request, read: async file => archives[file], verify: async () => ({ tables: 1, rows: 0 }) }, stored, deleted }
}

test('stores both archives, reads them back and reports only counts', async () => {
 const fake = github()
 const result = await storeOffsite(CONFIG, fake.deps)
 assert.deepEqual(result.schemas.map(item => item.schema), SCHEMAS)
 assert.equal(fake.stored.length, 2)
 assert.equal(JSON.stringify(result).includes('fixture-token'), false)
})

test('uploads nothing to a public repository and fails a bad read-back', async () => {
 const open = github({ isPrivate: false })
 await assert.rejects(storeOffsite(CONFIG, open.deps), /not private/)
 assert.equal(open.stored.length, 0)
 await assert.rejects(storeOffsite(CONFIG, github({ corrupt: true }).deps), /could not be decrypted and restored/)
 await assert.rejects(storeOffsite({ ...CONFIG, token: '' }, github().deps), /BACKUP_REPO_TOKEN/)
})

test('deletes the oldest copies above the cap, keeps the newest 7 and ignores other releases', async () => {
 const release = (day, size) => ({ id: day, tag_name: `backup-2027-01-${String(day).padStart(2, '0')}-9-1`, assets: [{ size }] })
 const releases = [...Array.from({ length: 10 }, (_, i) => release(i + 1, 10)), { id: 99, tag_name: 'v1', assets: [{ size: 1000 }] }]
 const fake = github({ releases })
 const removed = await pruneArchives(CONFIG, fake.deps.request, 85)
 assert.deepEqual(removed, ['backup-2027-01-02-9-1', 'backup-2027-01-01-9-1'])
 assert.equal(fake.deleted.length, 4)
 assert.equal((await pruneArchives(CONFIG, github({ releases }).deps.request, 1)).length, 3)
})
