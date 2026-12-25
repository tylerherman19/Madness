import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { adminCookie } from './support/admin'

// One Elite Eight pair covers two days. These check that every page counts a
// pick made on the weekend's other day, that the form follows what the server
// has saved, and that an organizer can enter or correct a pair. Phone size.

const fixture = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? '54329'}`
const SATURDAY = '7e57e118-0000-4000-8000-000000000327'
const SUNDAY = '7e57e118-0000-4000-8000-000000000328'
const phone = { viewport: { width: 375, height: 667 }, timezoneId: 'America/New_York' }
type Row = Record<string, unknown>

const rows = async (request: APIRequestContext, table: string, query = '') =>
  (await (await request.get(`${fixture}/${table}${query}`, { headers: { 'Accept-Profile': 'sandbox' } })).json()) as Row[]

async function testMode(admin: BrowserContext, action: string, extra: Row = {}) {
  const response = await admin.request.post('/api/admin/test-mode', { data: { action, ...extra } })
  const body = await response.json()
  expect(response.ok(), `${action}: ${JSON.stringify(body)}`).toBeTruthy()
  return body
}

async function weekend(browser: Browser, users: number) {
  expect((await fetch(`${fixture}/__test/reset`, { method: 'POST' })).ok).toBeTruthy()
  const admin = await browser.newContext(phone)
  await admin.addCookies([await adminCookie()])
  await testMode(admin, 'enable')
  const { lock } = await testMode(admin, 'seed_elite_eight', { users })
  const players = await rows(admin.request, 'players', '?order=full_name.asc')
  const teamsOf = async (n: number) =>
    (await rows(admin.request, 'picks', `?player_id=eq.${players[n - 1].id}`)).map((pick) => String(pick.team)).sort()
  const player = async (n: number) => {
    const context = await browser.newContext(phone)
    await context.addCookies((await admin.cookies()).filter((cookie) => cookie.name !== 'survivor_admin'))
    const login = await context.request.post('/api/auth/login', { data: { email: `test.elite${n}@nflsurvivor.internal`, password: 'madness-test' } })
    expect(login.ok(), await login.text()).toBeTruthy()
    return context
  }
  const games = await rows(admin.request, 'games')
  const final = async (team: string, winner: 'home' | 'away') => {
    const game_id = String(games.find((g) => g.home_team === team || g.away_team === team)!.id)
    await testMode(admin, 'set_score', { game_id, home_score: winner === 'home' ? 80 : 70, away_score: winner === 'away' ? 80 : 70 })
    await testMode(admin, 'finalize_game', { game_id })
  }
  return { admin, lock, teamsOf, player, final }
}

const save = async (context: BrowserContext, picks: [string, string][]) => {
  const response = await context.request.post('/api/picks/elite-eight', {
    data: { request_id: crypto.randomUUID(), picks: picks.map(([slate_id, team]) => ({ slate_id, team })) },
  })
  expect(response.ok(), await response.text()).toBeTruthy()
}

const pickState = async (context: BrowserContext) => (await (await context.request.get('/api/me')).json()).pick

async function enterPair(page: Page, player: string, button: string, teams: [string, string]) {
  await page.goto('/admin/players')
  await page.locator('.card').filter({ has: page.getByRole('link', { name: player, exact: true }) }).getByRole('button', { name: button }).click()
  const dialog = page.getByRole('dialog')
  // Clear both first, so neither list hides a team the other still holds.
  for (const n of [1, 2]) await dialog.getByLabel(`Team ${n}`).selectOption('')
  for (const n of [1, 2]) await dialog.getByLabel(`Team ${n}`).selectOption(teams[n - 1])
  await dialog.getByLabel('Reason for organizer entry or correction').fill('Texted before the deadline')
  await dialog.getByRole('button', { name: button }).click()
  await expect(page.getByText(`Picks submitted for ${player}: ${teams.join(' and ')}`)).toBeVisible()
}

test('a pair counts on both days, on every page', async ({ browser }) => {
  test.setTimeout(180_000)
  const { admin, lock, player, final } = await weekend(browser, 3)
  const bothSunday = await player(1)
  const bothSaturday = await player(2)
  const split = await player(3)
  await save(bothSunday, [[SUNDAY, 'DUKE'], [SUNDAY, 'PUR']])
  await save(bothSaturday, [[SATURDAY, 'CONN'], [SATURDAY, 'ARIZ']])
  await save(split, [[SATURDAY, 'CONN'], [SUNDAY, 'DUKE']])

  // Internal test accounts are left out of the standings; make these real ones.
  for (const entry of await rows(admin.request, 'players')) {
    const headers = { 'Accept-Profile': 'sandbox', 'Content-Profile': 'sandbox' }
    const data = { email: String(entry.email).replace('nflsurvivor.internal', 'example.test') }
    expect((await admin.request.patch(`${fixture}/players?id=eq.${entry.id}`, { headers, data })).ok()).toBeTruthy()
  }

  // Saturday, before the lock: two Sunday picks are still picks.
  const page = await bothSunday.newPage()
  expect(await pickState(bothSunday)).toBe('submitted')
  await page.goto('/')
  await expect(page.getByLabel('Pool and your pick')).toContainText('Picks saved')
  await expect(page.getByLabel('Pool and your pick')).toContainText('DUKE, PUR')
  await expect(page.locator('#standings')).toContainText('3 of 3 picks in')
  await page.goto('/sweat')
  await expect(page.getByLabel('Your status')).toContainText('DUKE plays Sunday')
  await expect(page.getByLabel('Your status')).not.toContainText('No pick')
  // Nobody else's standings row names a team before the lock.
  const other = await split.newPage()
  await other.goto('/')
  await expect(other.locator('#standings')).toContainText('Pick in')
  expect(await other.content()).not.toContain('PUR')

  // Saturday, after the lock: still picked, and Sunday's teams stay hidden.
  await testMode(admin, 'set_clock', { iso: lock })
  expect(await pickState(bothSunday)).toBe('locked')
  const board = await (await split.request.get('/api/sweat?sandbox=1')).text()
  expect(JSON.parse(board).allRevealed).toBe(true)
  expect(JSON.parse(board).games.map((g: { homeTeam: string }) => g.homeTeam).sort()).toEqual(['GONZ', 'HOU'])
  expect(board).not.toContain('PUR')

  // Saturday's win does not advance you while a Sunday game is left.
  await final('CONN', 'away')
  await final('ARIZ', 'away')
  await other.goto('/sweat')
  await expect(other.getByLabel('Your status')).toContainText('To play')
  await expect(other.getByLabel('Your status')).toContainText('DUKE plays Sunday')
  // The finished game's two rows line up, with no box behind the winner.
  const badge = (team: string) => other.locator('article').getByText(team, { exact: true }).last().boundingBox()
  const [won, lost] = [await badge('CONN'), await badge('HOU')]
  expect(Math.abs(won!.x - lost!.x)).toBeLessThan(1)
  expect(await other.locator('article').getByText('CONN', { exact: true }).last().evaluate((node) => getComputedStyle(node.parentElement!).backgroundColor)).toBe('rgba(0, 0, 0, 0)')

  // Sunday: two Saturday wins are not a missing pick, and picks are closed.
  const move = await admin.request.post('/api/admin/set-active-week', { data: { slate_id: SUNDAY, reason: 'Rehearsal: Sunday', override: true } })
  expect(move.ok(), await move.text()).toBeTruthy()
  expect(await pickState(bothSaturday)).toBe('locked')
  const sunday = await bothSaturday.newPage()
  await sunday.goto('/')
  await expect(sunday.getByLabel('Pool and your pick')).toContainText('Picks locked')
  await expect(sunday.getByLabel('Pool and your pick')).toContainText('CONN, ARIZ')
  await sunday.goto('/sweat')
  await expect(sunday.getByLabel('Your status')).toContainText('Won. Survive and Advance.')
  await expect(sunday.getByLabel('Your status')).toContainText('CONN won Saturday')
  const overview = await admin.newPage()
  await overview.goto('/admin')
  await expect(overview.getByText('Everyone alive has picked')).toBeVisible()
  for (const context of [admin, bothSunday, bothSaturday, split]) await context.close()
})

test('an organizer enters and corrects a pair, and an open form catches up', async ({ browser }) => {
  test.setTimeout(180_000)
  const { admin, lock, teamsOf, player } = await weekend(browser, 3)
  const one = await player(1)
  await save(one, [[SATURDAY, 'CONN'], [SUNDAY, 'DUKE']])
  const form = await one.newPage()
  await form.goto('/pick')
  await expect(form.getByText('2 of 2 picked')).toBeVisible()

  const page = await admin.newPage()
  await enterPair(page, 'Elite Tester 2', 'Submit Picks', ['HOU', 'AUB'])
  expect(await teamsOf(2)).toEqual(['AUB', 'HOU'])
  await enterPair(page, 'Elite Tester 1', 'Change Picks', ['PUR', 'DUKE'])
  expect(await teamsOf(1)).toEqual(['DUKE', 'PUR'])

  // The player's page is a pair behind. The save is refused in plain words,
  // the page loads what is saved, and the next try works.
  await form.getByRole('button', { name: /CONN/ }).click()
  await form.getByRole('button', { name: /GONZ/ }).click()
  await form.getByRole('button', { name: 'Save both picks' }).click()
  await expect(form.getByRole('alert').filter({ hasText: 'changed somewhere else' })).toContainText(/DUKE|PUR/)
  expect(await teamsOf(1)).toEqual(['DUKE', 'PUR'])
  await form.getByRole('button', { name: 'Save both picks' }).click()
  await expect(form.getByRole('status').filter({ hasText: 'Both picks saved' })).toBeVisible()
  expect(await teamsOf(1)).toEqual(['DUKE', 'GONZ'])

  // A form left open through the lock shows the assigned picks, not its own.
  const three = await player(3)
  const late = await three.newPage()
  await late.goto('/pick')
  await late.getByRole('button', { name: /HOU/ }).click()
  await late.getByRole('button', { name: /KU/ }).click()
  await testMode(admin, 'set_clock', { iso: lock })
  expect((await admin.request.post('/api/cron/auto-assign')).ok()).toBeTruthy()
  await late.getByRole('button', { name: 'Submit both picks' }).click()
  await expect(late.getByText('Your two picks are locked: CONN and DUKE. They were assigned to you at the deadline.')).toBeVisible()
  await expect(late.getByText('HOU and KU were not saved.')).toBeVisible()
  await expect(late.getByRole('button', { name: /CONN/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(late.getByRole('button', { name: /HOU/ })).toHaveAttribute('aria-pressed', 'false')

  // Organizers can still correct a pair after the lock; players cannot use that door.
  await enterPair(page, 'Elite Tester 3', 'Change Picks', ['HOU', 'KU'])
  expect(await teamsOf(3)).toEqual(['HOU', 'KU'])
  const forged = await three.request.post('/api/picks/elite-eight', { data: {
    request_id: crypto.randomUUID(), submitted_by_admin: true, reason: 'let me in',
    picks: [{ slate_id: SUNDAY, team: 'DUKE' }, { slate_id: SUNDAY, team: 'PUR' }],
  } })
  expect(forged.status()).toBe(401)
  expect(await teamsOf(3)).toEqual(['HOU', 'KU'])
  for (const context of [admin, one, three]) await context.close()
})
