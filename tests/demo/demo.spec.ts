import { expect, test, type Page } from '@playwright/test'

const login = async (page: Page, next = '/admin') => {
  await page.goto(`/login?next=${next}`)
  await page.getByLabel('Email').fill('Test@pickandpray.org')
  await page.getByLabel('Password').fill('Fixture-demo-1')
  await page.getByRole('button', { name: 'Log in' }).last().click()
  await expect(page).toHaveURL(new RegExp(`${next}$`))
}

test.use({ timezoneId: 'America/Chicago' })

test('day four is under way for anyone with the link', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Round of 32, Day 4' })).toBeVisible()
  await expect(page.getByText(/^1\d\d of 500 still alive$/)).toBeVisible()
  // Everyone knocked out, today included, is listed with the logo of the team that lost.
  const out = page.getByRole('table', { name: 'Eliminated entries' })
  await page.locator('input[placeholder="Find an entry"]:enabled').fill('Adam')
  await expect(out.getByText('Ohio State')).toBeVisible()
  const people = out.getByRole('row').filter({ hasText: 'Adam' })
  await expect(people.locator('img[src*="/teamlogos/"]')).toHaveCount(await people.count())
  await expect(page.getByText(/Slate \d/)).toHaveCount(0)
  await page.locator('input[placeholder="Find an entry"]:enabled').fill('')
  // The day has locked, so By team lists the teams picked, each with its real logo.
  await page.getByRole('tab', { name: 'By team' }).click()
  for (const name of ['Entries still alive', 'Eliminated entries']) {
    const teams = page.getByRole('table', { name }).getByRole('row').filter({ has: page.getByRole('rowheader') })
    await expect(teams.first()).toBeVisible()
    await expect(teams.locator('img[src*="/teamlogos/"]')).toHaveCount(await teams.count())
  }
  await expect(page.getByText('Locked in', { exact: true })).toHaveCount(0)
  await page.goto('/sweat')
  await expect(page.getByText('204 playing today')).toBeVisible()
  await expect(page.getByText(/1st Half|2nd Half|Halftime/).first()).toBeVisible()
  await expect(page.getByText(/^Updated \d+:\d\d PM$/)).toBeVisible()
  await page.goto('/schedule')
  await expect(page.getByText('Grand Canyon', { exact: true })).toBeVisible()
  await page.goto('/grid')
  await expect(page.getByRole('heading', { name: 'Pick grid' })).toBeVisible()
})

test('one login is both a player and the organizer', async ({ page }) => {
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/login\?next=\/admin/)
  await login(page)
  await expect(page.getByText('27 of 500 haven’t paid')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Testing' })).toHaveCount(0)
  await page.goto('/admin/system')
  await expect(page.getByText('Everything is running')).toBeVisible()
  for (const view of ['advanced', 'recovery', 'email']) {
    await page.goto(`/admin/system/${view}`)
    await expect(page.getByText(/Observed 3\/21\/2027/)).toBeVisible()
  }
})

test('a visitor’s pick is saved for them and nobody else', async ({ page, browser }) => {
  await login(page, '/pick')
  await expect(page.getByText('Day 5, Thursday, March 25')).toBeVisible()
  await page.getByText('Duke', { exact: true }).click()
  await page.getByRole('button', { name: 'Submit pick' }).click()
  await expect(page.getByText(/^Saved: Duke at/).first()).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: '1 Duke' })).toBeChecked()
  const other = await (await browser.newContext()).newPage()
  await login(other, '/pick')
  await expect(other.getByText('No team selected').first()).toBeVisible()
})

test('nothing else can be changed, even by the organizer', async ({ page }) => {
  await login(page)
  for (const path of ['/api/admin/pool-config', '/api/admin/test-mode', '/api/results', '/api/signup', '/api/forgot-pin']) {
    const response = await page.request.post(path, { data: {} })
    expect(response.status(), path).toBe(403)
    expect((await response.json()).error, path).toBe('This is a demo, so changes here are not saved.')
  }
})
