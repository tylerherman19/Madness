import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { adminCookie } from './support/admin'
import { clearEspn, espnEvent, setEspn } from './support/espn'

// The switch to March Madness before March: the home page with a countdown and a login, and no pool pages.
const DB = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? '54329'}`
const player = { email: 'player+test@example.test', password: 'FixturePass123!' }

// The pool cannot be switched to a tournament that has already tipped off.
test.skip(Date.now() >= Date.parse('2027-03-18T16:00:00Z'), 'The 2027 tournament has started')

test.afterEach(clearEspn)

test.beforeEach(async ({ request, page }) => {
  expect((await request.post(`${DB}/__test/reset`)).ok()).toBeTruthy()
  expect((await request.patch(`${DB}/pools?is_active=eq.true`, { data: { season_year: 2027 } })).ok()).toBeTruthy()
  expect((await request.patch(`${DB}/slates?is_active=eq.true`, { data: { season_year: 2027 } })).ok()).toBeTruthy()
  await page.context().addCookies([await adminCookie()])
})

const activePool = async (request: APIRequestContext) => (await (await request.get(`${DB}/pools?is_active=eq.true`)).json())[0]

async function chooseMode(page: Page, mode: 'March Madness' | 'Regular Season') {
  await page.goto('/admin/config')
  await page.getByRole('radio', { name: mode }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Switch Mode' }).click()
}

test('switching to March Madness leaves only the home page with a countdown, and switches back', async ({ page, request }) => {
  await chooseMode(page, 'March Madness')
  await expect(page.getByText('Now running in March Madness mode.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Counting down to March 18' })).toBeVisible()
  expect(await activePool(request)).toMatchObject({ competition_mode: 'march-madness', status: 'upcoming' })

  for (const path of ['/grid', '/schedule', '/sweat', '/']) {
    await page.goto(path)
    await expect(page, path).toHaveURL('/')
    await expect(page.getByRole('timer')).toHaveText(/^\d+d \d+:\d\d:\d\d$/)
  }
  await expect(page.getByRole('link', { name: 'Schedule' })).toHaveCount(0)
  for (const name of ['Standings', 'Rules']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: 'Other Player No pick yet' })).toBeVisible()
  await page.screenshot({ path: 'test-results/countdown-desktop.png', fullPage: true })

  await page.getByRole('main').getByRole('link', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/login')
  await page.getByLabel('Email').fill(player.email)
  await page.getByLabel('Password').fill(player.password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByText('You’re in')).toBeVisible()
  await expect(page.getByRole('row', { name: 'You No pick yet' })).toBeVisible()
  await page.goto('/pick')
  await expect(page).toHaveURL('/')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/countdown-phone-in.png', fullPage: true })
  // A click before the page is interactive does nothing, so try until the menu is there.
  const menu = page.getByRole('navigation', { name: 'Menu' })
  await expect(async () => {
    if (!(await menu.isVisible())) await page.getByRole('button', { name: 'Open menu' }).click()
    await expect(menu).toBeVisible({ timeout: 500 })
  }).toPass()
  await expect(menu.getByRole('link')).toHaveText(['Standings', 'Rules'])
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByRole('main').getByRole('link', { name: 'Log in' })).toBeVisible()
  await page.goto('/')
  await page.screenshot({ path: 'test-results/countdown-phone.png', fullPage: true })

  // New players can still join during the countdown.
  const joined = await request.post('/api/signup', { data: { full_name: 'March Player', email: 'march@example.test', phone: '6085551234', venmo: '@march', password: 'Fixture password 1' } })
  expect(joined.status(), await joined.text()).toBe(200)

  // Going back needs a game day whose picks are still open.
  await chooseMode(page, 'Regular Season')
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('The mode was not changed')
  expect((await activePool(request)).competition_mode).toBe('march-madness')
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  setEspn({ [soon.replaceAll('-', '')]: [espnEvent('soon1', `${soon}T18:00:00Z`, ['DUKE', '150'], ['UNC', '153'])] })
  await page.getByRole('dialog').getByRole('button', { name: 'Switch Mode' }).click()
  await expect(page.getByText('Now running in Regular Season mode.')).toBeVisible()
  expect((await (await request.get(`${DB}/slates?is_active=eq.true`)).json())[0].slate_date).toBe(soon)
  expect(await activePool(request)).toMatchObject({ competition_mode: 'regular-season', status: 'live' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeVisible()
})

test('a contest with picks is archived only after typing START FRESH', async ({ page, request }) => {
  const picked = await request.post(`${DB}/picks`, { data: { player_id: '00000000-0000-4000-8000-000000000002', slate_id: '00000000-0000-4000-8000-000000000001', team: 'A' } })
  expect(picked.ok(), await picked.text()).toBeTruthy()
  await chooseMode(page, 'March Madness')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('alert')).toContainText('2 entries and 1 pick')
  expect((await activePool(request)).competition_mode).toBe('regular-season')
  await expect(dialog.getByRole('button', { name: 'Archive and switch' })).toBeDisabled()
  await page.screenshot({ path: 'test-results/countdown-archive.png' })
  await dialog.getByLabel(/Type START FRESH/).fill('START FRESH')
  await dialog.getByRole('button', { name: 'Archive and switch' }).click()
  await expect(page.getByText('Now running in March Madness mode.')).toBeVisible()
  expect(await (await request.get(`${DB}/players`)).json()).toHaveLength(0)
})

test('the organizer can open March 18 by hand, but only once all 16 games are confirmed', async ({ page, request }) => {
  await chooseMode(page, 'March Madness')
  const open = page.getByRole('button', { name: 'Check March 18 and open now' })
  const games = Array.from({ length: 16 }, (_, i) => {
    const event = espnEvent(`m${i}`, '2027-03-18T18:00:00Z', [`H${i}`, `${100 + i}`], [`A${i}`, `${200 + i}`])
    event.competitions = event.competitions.map(competition => ({
      ...competition,
      notes: [{ headline: "NCAA Men's Basketball Championship - East Region - 1st Round" }],
      competitors: competition.competitors.map((side, j) => ({ ...side, curatedRank: { current: j ? 16 - (i % 8) : 1 + (i % 8) } })),
    }))
    return event
  })
  setEspn({ 20270318: games.slice(0, 15) })
  await open.click()
  await expect(page.getByText('Not ready yet: 15 of 16 March 18 games are confirmed.')).toBeVisible()
  expect((await activePool(request)).status).toBe('upcoming')

  setEspn({ 20270318: games })
  await open.click()
  await expect(page.getByRole('heading', { name: 'Counting down to March 18' })).toHaveCount(0)
  expect((await activePool(request)).status).toBe('open')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Picks are open' })).toBeVisible()
  await page.goto('/schedule')
  await expect(page).toHaveURL('/schedule')
})
