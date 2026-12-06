import { expect, test } from '@playwright/test'
import { adminCookie } from './support/admin'

const DB = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? '54329'}`
const email = 'imported-player@example.test'
const password = 'March fixture password'

test('CSV setup link signs in a new player and deletion preserves an accepted pick', async ({ request }) => {
  expect((await request.post(`${DB}/__test/reset`)).ok()).toBeTruthy()
  const admin = await adminCookie()
  const headers = { Cookie: `${admin.name}=${admin.value}` }
  const csv = 'Full Name,Phone,Email,Venmo,Paid\n"Smith, Jo",,' + email + ',,yes'
  const imported = await request.post('/api/import', { headers, data: { csv } })
  expect(imported.status()).toBe(200)
  expect(imported.headers()['cache-control']).toContain('no-store')
  const { setupLinks, count, errors } = await imported.json()
  expect(count).toBe(1)
  expect(errors).toEqual([])
  expect(setupLinks[0].fullName).toBe('Smith, Jo')
  const token = new URL(setupLinks[0].resetUrl).hash.slice('#token='.length)
  expect(token).toMatch(/^[a-f0-9]{64}$/)
  const rejected = await request.post('/api/auth/reset-password', { data: { token, password: '🏀'.repeat(19) } })
  expect(rejected.status()).toBe(400)
  expect((await rejected.json()).error).toContain('72 bytes')
  expect((await request.post('/api/auth/reset-password', { data: { token, password } })).ok()).toBeTruthy()
  expect((await request.post('/api/auth/login', { data: { email, password } })).ok()).toBeTruthy()
  const player = (await (await request.get(`${DB}/players?email=eq.${email}`)).json())[0]
  const slateId = '00000000-0000-4000-8000-000000000001'
  expect((await request.post('/api/picks', { data: { slate_id: slateId, team: 'A' } })).ok()).toBeTruthy()
  const deletion = await request.delete(`/api/players/${player.id}`, { headers, data: { reason: 'Fixture cleanup attempt' } })
  expect(deletion.status()).toBe(409)
  expect((await deletion.json()).error).toContain('recorded picks')
  expect(await (await request.get(`${DB}/picks?player_id=eq.${player.id}`)).json()).toHaveLength(1)
})

test('an invite needs explicit browser confirmation and keeps the token off the request URL', async ({ page }) => {
  const { signSandboxToken } = await import('../src/lib/sandboxTokens')
  const token = await signSandboxToken('invite', { SESSION_SECRET: 'fixture-only-signing-secret-at-least-32-characters' })
  await page.goto(`/test-mode/join#token=${token}`)
  expect((await page.context().cookies()).some(cookie => cookie.name === 'survivor_test_mode')).toBe(false)
  const joinRequest = page.waitForRequest(request => request.url().endsWith('/api/test-mode/join'))
  await page.getByRole('button', { name: 'Enter Testing Mode' }).click()
  const submitted = await joinRequest
  expect(submitted.method()).toBe('POST')
  expect(submitted.url()).not.toContain(token)
  await expect(page).toHaveURL('/')
  expect((await page.context().cookies()).some(cookie => cookie.name === 'survivor_test_mode')).toBe(true)
})
