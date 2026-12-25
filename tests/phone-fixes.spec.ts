import { expect, test } from '@playwright/test'
import { adminCookie } from './support/admin'

const fixture = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? '54329'}`
const SLATE = '00000000-0000-4000-8000-000000000001'
const seed = { 'x-fixture-seed': '1', Prefer: 'return=representation' }

test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York' })
test.beforeEach(async ({ request }) => { expect((await request.post(`${fixture}/__test/reset`)).ok()).toBeTruthy() })

// The day needs enough games to scroll.
async function addGames(request: import('@playwright/test').APIRequestContext) {
  const response = await request.post(`${fixture}/games`, { headers: seed, data: Array.from({ length: 9 }, (_, i) => ({
    slate_id: SLATE, espn_event_id: `phone-${i}`, home_team: `HM${i}`, away_team: `AW${i}`, home_team_id: `ph${i}`, away_team_id: `pa${i}`,
    tip_time: '2099-01-01T19:00:00Z', result: 'pending', status_state: 'pre',
  })) })
  expect(response.ok(), await response.text()).toBeTruthy()
}

test('a refused pick says so in the bar at the bottom of a phone', async ({ page }) => {
  await addGames(page.request)
  await page.request.post('/api/auth/login', { data: { email: 'player+test@example.test', password: 'FixturePass123!' } })
  await page.route('**/api/picks', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { error: 'This team is no longer available.' } }) : route.continue())
  await page.goto('/pick')
  await page.getByRole('radio', { name: /HM8/ }).click()
  await page.getByRole('button', { name: 'Submit pick' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'HM8 was not saved' })
  await expect(alert).toHaveCount(1)
  await expect(alert).toBeInViewport({ ratio: 1 })
})

test('an unconfirmed pick can be checked from the bar', async ({ page }) => {
  await addGames(page.request)
  await page.request.post('/api/auth/login', { data: { email: 'player+test@example.test', password: 'FixturePass123!' } })
  await page.route('**/api/picks**', (route) => route.abort('failed'))
  await page.goto('/pick')
  await page.getByRole('radio', { name: /HM8/ }).click()
  await page.getByRole('button', { name: 'Submit pick' }).click()
  await expect(page.getByRole('button', { name: 'Check saved pick' }).last()).toBeInViewport({ ratio: 1 })
})

test('the result confirmation opens at the tapped game', async ({ page }) => {
  await addGames(page.request)
  await page.context().addCookies([await adminCookie()])
  await page.goto('/admin/results')
  for (const n of [0, 9]) {
    await page.getByRole('button', { name: 'Home Win' }).nth(n).click()
    const panel = page.getByRole('dialog', { name: 'Confirm result change' })
    await expect(panel.getByLabel('Affected entries')).toBeVisible()
    await expect(panel).toBeFocused()
    await expect(panel.getByRole('button', { name: 'Confirm' })).toBeInViewport({ ratio: 1 })
    await panel.getByRole('button', { name: 'Cancel' }).click()
  }
})

test('game times are in the viewer’s own zone on every public page', async ({ page }) => {
  await addGames(page.request) // 19:00 UTC: 2:00 PM Eastern, 1:00 PM Central
  await page.goto('/schedule')
  await expect(page.getByText('Times are EST.')).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByText('2:00 PM', { exact: true })).toHaveCount(9)
  await expect(main.getByText('1:00 PM', { exact: true })).toHaveCount(1) // the fixture's own earlier game
  await expect(page.getByLabel('Scores', { exact: true })).toContainText('2:00 PM')
  await page.goto('/sweat')
  await expect(main).toContainText('Times are EST')
})

test('a pick grid full of results does not make the page wider than the phone', async ({ page }) => {
  const day = (n: number) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`
  const id = '00000000-0000-4000-8000-000000000399'
  const days = Array.from({ length: 8 }, (_, n) => n)
  const add = async (table: string, data: object[]) => {
    const response = await page.request.post(`${fixture}/${table}`, { headers: seed, data })
    expect(response.ok(), await response.text()).toBeTruthy()
  }
  await add('slates', days.map((n) => ({ id: day(n), slate_number: 50 + n, slate_date: `2098-12-${10 + n}`, season_year: 2099, is_active: false, locks_at: `2020-12-${10 + n}T18:00:00Z` })))
  await add('games', days.map((n) => ({ slate_id: day(n), espn_event_id: `grid-${n}`, home_team: `HG${n}`, away_team: `AG${n}`, home_team_id: `hg${n}`, away_team_id: `ag${n}`, tip_time: `2020-12-${10 + n}T18:00:00Z`, result: 'home_win', status_state: 'post' })))
  await add('players', [{ id, full_name: 'Grid Player', email: 'grid@example.test', pin_hash: 'x', status: 'alive', paid: true }])
  await add('picks', days.map((n) => ({ player_id: id, slate_id: day(n), team: `HG${n}` })))
  await page.goto('/grid')
  await expect(page.getByRole('row', { name: /Grid Player/ })).toContainText('HG7')
  await page.getByRole('button', { name: /later/i }).click()
  await expect(page.getByRole('cell', { name: /HG7/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('a long entry name wraps in the pick grid', async ({ page }) => {
  const response = await page.request.post(`${fixture}/players`, { headers: seed, data: [{
    full_name: 'Alexandria Montgomery-Fitzgerald the Third', email: 'long@example.test', pin_hash: 'x', status: 'alive', paid: true }] })
  expect(response.ok(), await response.text()).toBeTruthy()
  await page.goto('/grid')
  const box = await page.getByRole('rowheader', { name: /Alexandria/ }).boundingBox()
  expect(box!.width).toBeLessThanOrEqual(130)
})
