import { expect, test, type Locator, type Page } from '@playwright/test'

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
  // The demo's games have started, so nobody can join it.
  await page.goto('/signup')
  await expect(page.getByRole('heading', { name: 'Sign-ups are closed' })).toBeVisible()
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

// Here because the fault it guards against (lib/arrivalHash.ts) only shows in a production build.
test('the logo always goes to the top of the home page', async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true })
  const page = await phone.newPage()
  const logo = page.getByRole('link', { name: 'Pick and Pray, home' })
  const atTop = async () => {
    await expect(page).toHaveURL('/')
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  }
  // Opened at a section, as a phone does when it reopens the tab.
  await page.goto('/#standings')
  await expect(page.locator('#standings')).toBeInViewport()
  await expect(page).toHaveURL('/#standings')
  await logo.tap()
  await atTop()
  for (const [name, path] of [['Pick grid', '/grid'], ['Rules', '/#rules'], ['Schedule', '/schedule']]) {
    await page.getByRole('button', { name: 'Open menu' }).tap()
    await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name }).tap()
    await expect(page).toHaveURL(path)
    await logo.tap()
    await atTop()
  }
  // With the menu open at home, the logo closes it.
  await page.getByRole('button', { name: 'Open menu' }).tap()
  await logo.tap()
  await expect(page.getByRole('navigation', { name: 'Menu' })).toHaveCount(0)
  // The menu eases open and shut instead of appearing and vanishing. Partway
  // through each, some of it shows and some does not.
  const cut = () => page.locator('#site-menu').evaluate((menu) => {
    const [slide] = menu.getAnimations()
    slide.pause()
    slide.currentTime = 160
    const bottom = getComputedStyle(menu).clipPath.match(/([\d.]+)%/)
    slide.play()
    return Number(bottom?.[1])
  })
  for (const name of ['Open menu', 'Close menu']) {
    await page.getByRole('button', { name }).tap()
    const hidden = await cut()
    expect(hidden).toBeGreaterThan(0)
    expect(hidden).toBeLessThan(100)
  }
  await expect(page.locator('#site-menu')).toHaveCount(0)
  // The whole height of the bar is the logo's, not just the letters.
  expect((await logo.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await phone.close()
})

test('what a tap opens grows and shrinks instead of jumping', async ({ page }) => {
  // Hold the movement halfway, read the height, then let it finish.
  const halfway = (panel: Locator) => panel.evaluate((el) => {
    const moves = el.getAnimations()
    for (const move of moves) { move.pause(); move.currentTime = 120 }
    const height = el.getBoundingClientRect().height
    for (const move of moves) move.finish()
    return height
  })
  await page.goto('/')
  const rules = page.locator('#rules details')
  const list = rules.locator('> div')
  await expect(list).toBeHidden()
  for (const open of [true, false]) {
    await page.getByText('All rules').click()
    const height = await halfway(list)
    expect(height).toBeGreaterThan(0)
    if (open) {
      await expect(list.getByRole('listitem').first()).toBeVisible()
      expect((await list.boundingBox())!.height).toBeGreaterThan(height)
    }
  }
  await expect(rules).not.toHaveAttribute('open')

  await page.goto('/sweat')
  await page.getByRole('button', { name: 'Show names' }).first().click()
  const names = page.locator('[class*=scoreNames]')
  await expect(names.first()).toBeVisible()
  await page.getByRole('button', { name: 'Hide names' }).first().click()
  await expect(names).toHaveCount(0)
})
