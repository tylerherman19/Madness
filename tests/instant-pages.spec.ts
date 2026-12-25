import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// Pages are kept in the browser for a moment and fetched ahead of the click.
// These check that nothing kept that way is ever stale after the visitor
// changes something, or shown to the wrong visitor.

const FIXTURE_DB = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? '54329'}`
const SLATE = '00000000-0000-4000-8000-000000000001'
const OTHER_PLAYER = '00000000-0000-4000-8000-000000000003'
const PLAYER = '00000000-0000-4000-8000-000000000002'
const PASSWORD = 'FixturePass123!'

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${FIXTURE_DB}/__test/reset`)).ok()).toBeTruthy()
})

const nav = (page: Page) => page.getByRole('navigation', { name: 'Pool' })
const home = (page: Page) => page.getByRole('link', { name: 'Pick and Pray, home' })

async function apiLogin(client: APIRequestContext, email: string) {
  expect((await client.post('/api/auth/login', { data: { email, password: PASSWORD } })).ok()).toBeTruthy()
}
async function formLogin(page: Page, email: string) {
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(page).toHaveURL(/\/pick$/)
}

test('a pick saved after visiting Home shows on Home straight away', async ({ page }) => {
  await apiLogin(page.request, 'player+test@example.test')
  await page.goto('/')
  await expect(page.getByText('Pick saved')).toHaveCount(0)
  await page.getByRole('main').getByRole('link', { name: 'Make your pick' }).click()
  await expect(page).toHaveURL(/\/pick$/)
  await page.getByRole('radio').first().click()
  await page.getByRole('button', { name: 'Submit pick' }).first().click()
  await expect(page.getByText(/^Saved: /).first()).toBeVisible()
  await home(page).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText('Pick saved').first()).toBeVisible()
})

test('a pick changed on another device replaces the copy this browser kept', async ({ page, playwright, baseURL }) => {
  await apiLogin(page.request, 'player+test@example.test')
  await page.goto('/')
  // Rest on the button so its page is fetched, then come back to it later.
  await page.getByRole('main').getByRole('link', { name: 'Make your pick' }).hover()
  const phone = await playwright.request.newContext({ baseURL })
  await apiLogin(phone, 'player+test@example.test')
  await page.waitForTimeout(11_000)
  expect((await phone.post('/api/picks', { data: { slate_id: SLATE, team: 'A' } })).ok()).toBeTruthy()
  await phone.dispose()
  await page.getByRole('main').getByRole('link', { name: 'Make your pick' }).click()
  await expect(page).toHaveURL(/\/pick$/)
  await expect(page.getByRole('button', { name: 'Change pick' }).first()).toBeVisible()
})

test('logging out and in as someone else never shows the previous player', async ({ page }) => {
  const main = page.getByRole('main')
  await page.goto('/login')
  await formLogin(page, 'player+test@example.test')
  expect((await page.request.post('/api/picks', { data: { slate_id: SLATE, team: 'A' } })).ok()).toBeTruthy()
  await home(page).click()
  await expect(main.getByText('Pick saved').first()).toBeVisible()
  await nav(page).getByRole('button', { name: 'Log out' }).click()
  await expect(nav(page).getByRole('button', { name: 'Log out' })).toHaveCount(0)
  await expect(main.getByText('Pick saved')).toHaveCount(0)
  await nav(page).getByRole('link', { name: 'Schedule' }).click()
  await page.getByRole('banner').getByRole('link', { name: 'Log in' }).click()
  await formLogin(page, 'other@example.test')
  await home(page).click()
  await expect(main).toContainText('No pick submitted')
  await expect(main.getByText('Pick saved')).toHaveCount(0)
})

test('a session ended elsewhere cannot open the pick page', async ({ page, request }) => {
  await apiLogin(page.request, 'player+test@example.test')
  expect((await page.goto('/pick'))?.url()).toMatch(/\/pick$/)
  const changed = await request.patch(`${FIXTURE_DB}/players?id=eq.${PLAYER}`, { data: { pin_hash: 'changed-elsewhere' } })
  expect(changed.ok(), await changed.text()).toBeTruthy()
  const html = await (await page.request.get('/pick')).text()
  expect(html).not.toContain('Today&#x27;s teams')
  await page.goto('/pick')
  await expect(page).toHaveURL(/\/login/)
})

test('the pick grid says a hidden pick is in without sending the team', async ({ page, request }) => {
  const seed = { 'Content-Type': 'application/json', Prefer: 'return=representation' }
  const game = await request.post(`${FIXTURE_DB}/games`, { headers: seed, data: { slate_id: SLATE, espn_event_id: 'hidden', home_team: 'ZQHID', away_team: 'ZQOPP', home_team_id: 'zqh', away_team_id: 'zqo', tip_time: '2099-03-19T18:00:00Z', result: 'pending', status_state: 'pre' } })
  expect(game.ok(), await game.text()).toBeTruthy()
  const pick = await request.post(`${FIXTURE_DB}/picks`, { headers: seed, data: { player_id: OTHER_PLAYER, slate_id: SLATE, team: 'ZQHID' } })
  expect(pick.ok(), await pick.text()).toBeTruthy()
  await expect(async () => {
    await page.goto('/grid')
    await expect(page.getByRole('cell', { name: 'Pick in' })).toBeVisible({ timeout: 1000 })
  }).toPass()
  expect(await (await page.request.get('/grid')).text()).not.toContain('ZQHID')
})
