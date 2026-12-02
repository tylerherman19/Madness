import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateBudget, updateCpuMode } from './check-hobby-cpu.mjs'

test('warns at two hours or on a projected overage and conserves at three hours', () => {
  assert.deepEqual(evaluateBudget('120', ''), { rolling: 120, projected: null, warning: true, conserve: null })
  assert.deepEqual(evaluateBudget('90', '240'), { rolling: 90, projected: 240, warning: true, conserve: null })
  assert.equal(evaluateBudget('180', '').conserve, true)
  assert.equal(evaluateBudget('119.9', '170').conserve, false)
  assert.equal(evaluateBudget('119.9', '').conserve, null)
  assert.throws(() => evaluateBudget('', ''), /nonnegative number/)
})

test('changes optional work only on the known production API and validates its response', async () => {
  const env = { SUPABASE_URL: 'https://ugyimdqnyanmxayhdvje.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'fixture-only' }
  const calls = []
  const request = async (url, options) => {
    calls.push(url)
    assert.equal(options.redirect, 'error')
    assert.deepEqual(JSON.parse(options.body), { p_enabled: true })
    return Response.json(true)
  }
  await updateCpuMode(null, {}, request)
  await updateCpuMode(true, env, request)
  await assert.rejects(updateCpuMode(true, { ...env, SUPABASE_URL: 'https://example.com' }, request), /restricted/)
  await assert.rejects(updateCpuMode(true, env, async () => Response.json(false)), /could not be verified/)
  assert.deepEqual(calls, ['https://ugyimdqnyanmxayhdvje.supabase.co/rest/v1/rpc/set_madness_cpu_conserve'])
})
