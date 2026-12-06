import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { automationEnabled, outboxDeliveryEnabled, tournamentReliabilityEnabled } from './automationConfig.ts'
import { parsePlayerCsv } from './playerImportCsv.ts'
import { signSandboxToken, verifySandboxToken } from './sandboxTokens.ts'
import { readSessionSecret } from './sessionSecret.ts'

test('production always selects durable operations and requires a strong signing secret', () => {
  const production = { VERCEL_ENV: 'production', AUTOMATION_V2_ENABLED: 'False', TOURNAMENT_RELIABILITY_ENABLED: '0' }
  assert.equal(automationEnabled(production), true)
  assert.equal(tournamentReliabilityEnabled(production), true)
  assert.equal(automationEnabled({}), false)
  assert.equal(tournamentReliabilityEnabled({}), false)
  assert.equal(outboxDeliveryEnabled({ ...production, OUTBOX_DELIVERY_ENABLED: 'true' }), false)
  assert.throws(() => readSessionSecret({ ...production, SESSION_SECRET: 'placeholder' }))
})

test('bulk player imports accept standard quoting and reject password spreadsheets', () => {
  const header = 'Full Name, Phone, Email, Venmo, Paid'
  assert.deepEqual(parsePlayerCsv(`\uFEFF${header}\r\n"Smith, ""Jo""",,"jo@example.test","@jo",yes\r\n`),
    [['Smith, "Jo"', '', 'jo@example.test', '@jo', 'yes']])
  assert.deepEqual(parsePlayerCsv(`${header}\n"Jo\r\nSmith",,jo@example.test,,`),
    [['Jo\r\nSmith', '', 'jo@example.test', '', '']])
  assert.throws(() => parsePlayerCsv(`${header},Password\nA,,a@test.invalid,,,unused`), /Remove the Password/)
  assert.throws(() => parsePlayerCsv(`${header}\n"unclosed,quote`), /Invalid quoting/)
})

test('sandbox invite and browser tokens are scoped independently and to their deployment', async () => {
  const secret = randomBytes(32).toString('base64')
  const production = { SESSION_SECRET: secret, VERCEL_ENV: 'production' }
  const preview = { SESSION_SECRET: secret, VERCEL_ENV: 'preview' }
  const invite = await signSandboxToken('invite', production)
  assert.equal(await verifySandboxToken(invite, 'invite', production), true)
  assert.equal(await verifySandboxToken(invite, 'invite', preview), false)
  assert.equal(await verifySandboxToken(invite, 'browser', production), false)
  const browser = await signSandboxToken('browser', preview)
  assert.equal(await verifySandboxToken(browser, 'browser', preview), true)
  assert.equal(await verifySandboxToken(browser, 'invite', preview), false)
})
