// Second copy of the encrypted nightly backup, outside Supabase, as release
// files in a PRIVATE GitHub repository that holds nothing else. Uploads both
// archives, reads them back, decrypts and restores them into an isolated
// in-memory database, then deletes the oldest copies above the size cap.
//
// Needs BACKUP_REPO_TOKEN: a fine-grained token for that one repository with
// Contents read and write. Without it the step only warns.
//
// Never prints backup content, credentials or provider response bodies.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decryptBackupWithKeys, snapshotDigest } from './backup.mjs'
import { restoreCheck } from './restore-check.mjs'

export const MAX_BYTES = 500_000_000
export const KEEP_AT_LEAST = 7
const SCHEMAS = ['public', 'sandbox']
const API = 'https://api.github.com'
const UPLOADS = 'https://uploads.github.com'
const TAG = /^backup-\d{4}-\d{2}-\d{2}-\d+-\d+$/
export class OffsiteBackupError extends Error {}

const headers = (token, extra = {}) => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'madness-backup', ...extra })

async function call(request, label, url, options) {
 const response = await request(url, { signal: AbortSignal.timeout(120000), ...options })
 if (!response.ok) throw new OffsiteBackupError(`Backup repository ${label} failed (HTTP ${response.status})`)
 return response
}

// Refuse to write anything into a repository that is, or became, public.
export async function assertPrivate({ repo, token }, request = fetch) {
 const body = await (await call(request, 'lookup', `${API}/repos/${repo}`, { headers: headers(token) })).json()
 if (body?.private !== true) throw new OffsiteBackupError('The backup repository is not private; nothing was uploaded')
}

async function listReleases({ repo, token }, request) {
 const releases = []
 for (let page = 1; ; page++) {
  const batch = await (await call(request, 'list', `${API}/repos/${repo}/releases?per_page=100&page=${page}`, { headers: headers(token) })).json()
  releases.push(...batch)
  if (batch.length < 100) return releases
 }
}

// Newest first by the date and run in the tag. Anything else is left alone.
export async function pruneArchives(target, request = fetch, maxBytes = MAX_BYTES) {
 const releases = (await listReleases(target, request)).filter(release => TAG.test(release.tag_name))
  .sort((a, b) => b.tag_name.localeCompare(a.tag_name, 'en', { numeric: true }))
 let total = 0
 const removed = []
 for (const [index, release] of releases.entries()) {
  total += release.assets.reduce((sum, asset) => sum + asset.size, 0)
  if (index < KEEP_AT_LEAST || total <= maxBytes) continue
  await call(request, 'cleanup', `${API}/repos/${target.repo}/releases/${release.id}`, { method: 'DELETE', headers: headers(target.token) })
  await call(request, 'cleanup', `${API}/repos/${target.repo}/git/refs/tags/${release.tag_name}`, { method: 'DELETE', headers: headers(target.token) })
  removed.push(release.tag_name)
 }
 return removed
}

export async function storeOffsite({ repo, token, keys, runId, attempt = '1', now = new Date(), files }, { request = fetch, read = readFile, verify = restoreCheck } = {}) {
 if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !token) throw new OffsiteBackupError('Set the backup repository and BACKUP_REPO_TOKEN')
 if (!/^[1-9][0-9]{0,19}$/.test(String(runId)) || !/^[1-9][0-9]{0,3}$/.test(String(attempt))) throw new OffsiteBackupError('A workflow run id and attempt are required')
 await assertPrivate({ repo, token }, request)
 const day = now.toISOString().slice(0, 10)
 const tag = `backup-${day}-${runId}-${attempt}`
 const release = await (await call(request, 'release', `${API}/repos/${repo}/releases`, {
  method: 'POST', headers: headers(token, { 'Content-Type': 'application/json' }), body: JSON.stringify({ tag_name: tag, name: tag }),
 })).json()
 const results = []
 for (const schema of SCHEMAS) {
  const local = await read(files[schema], 'utf8')
  const asset = await (await call(request, 'upload', `${UPLOADS}/repos/${repo}/releases/${release.id}/assets?name=backup-${schema}.json.enc`, {
   method: 'POST', headers: headers(token, { 'Content-Type': 'application/octet-stream' }), body: local,
  })).json()
  // The download redirects to a signed address; fetch drops the token there.
  const stored = await (await call(request, 'download', `${API}/repos/${repo}/releases/assets/${asset.id}`, { headers: headers(token, { Accept: 'application/octet-stream' }) })).text()
  let restored
  try {
   const snapshot = decryptBackupWithKeys(JSON.parse(stored), keys)
   const original = decryptBackupWithKeys(JSON.parse(local), keys)
   if (snapshot?.schema !== schema || JSON.stringify(snapshotDigest(snapshot)) !== JSON.stringify(snapshotDigest(original))) throw new Error('mismatch')
   restored = await verify(snapshot)
  } catch { throw new OffsiteBackupError(`Stored ${schema} copy could not be decrypted and restored in isolation`) }
  results.push({ schema, tables: restored.tables, rows: restored.rows })
 }
 const pruned = await pruneArchives({ repo, token }, request)
 return { ok: true, day, schemas: results, pruned: pruned.length }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const { BACKUP_REPO: repo, BACKUP_REPO_TOKEN: token } = process.env
 if (!token) {
  console.log('::warning::No second backup copy: BACKUP_REPO_TOKEN is not set')
 } else {
  try {
   console.log(JSON.stringify(await storeOffsite({
    repo, token,
    keys: [process.env.BACKUP_ENCRYPTION_KEY, process.env.BACKUP_ENCRYPTION_KEY_PREVIOUS].filter(Boolean),
    runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1',
    files: Object.fromEntries(SCHEMAS.map(schema => [schema, `work/backup-${schema}.json.enc`])),
   })))
  } catch (error) {
   console.error(error instanceof OffsiteBackupError ? error.message : 'Second backup copy failed')
   process.exitCode = 1
  }
 }
}
