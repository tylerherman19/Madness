import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const workflow = readFileSync(new URL('../../.github/workflows/operations.yml', import.meta.url), 'utf8')
const worker = fileURLToPath(new URL('../../scripts/worker-request.mjs', import.meta.url))
const stub = `data:text/javascript,${encodeURIComponent(`
globalThis.fetch = async (url) => {
  console.log(new URL(url).search || '(legacy)')
  return Response.json(JSON.parse(process.env.WORKER_FIXTURE_RESPONSE))
}
`)}`

function runWorker(workload: string, body: object) {
  return spawnSync(process.execPath, ['--import', stub, worker, workload], {
    encoding: 'utf8',
    env: { ...process.env, CRON_SECRET: 'fixture-only', WORKER_FIXTURE_RESPONSE: JSON.stringify(body) },
  })
}

test('worker recovery is manual and makes a single request', () => {
  assert.match(workflow, /workflow_dispatch:/)
  assert.doesNotMatch(workflow, /\b(schedule|matrix):/)
  const result = runWorker('batch', { ok: true, failed: [] })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.split('\n').filter(line => line === '?batch=1').length, 1)
})

test('manual worker fails on a disabled worker or a reported batch failure', () => {
  const disabled = runWorker('legacy', { ok: true, enabled: false })
  assert.equal(disabled.status, 1, disabled.stderr)
  assert.match(disabled.stdout, /\(legacy\)/)
  const failed = runWorker('batch', { ok: true, failed: ['reminders'] })
  assert.equal(failed.status, 1, failed.stderr)
  assert.match(failed.stdout, /"failed":1/)
})
