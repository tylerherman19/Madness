'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link, { usePagesAhead } from './PoolLink'
import BrandMark from './BrandMark'
import LogoutButton from './LogoutButton'
import type { CompetitionMode } from '@/lib/competition'
import type { PickState, Viewer } from '@/lib/viewerState'
import { themeStyle } from '@/lib/poolTheme'
import { rememberMode, usePoolMode, useRememberedMode } from './PoolMode'
import { useEased } from './useEased'
import { useViewer } from './useViewer'
import s from './pp.module.css'

// Same links on every screen size: across the top on a computer, in the menu
// on a phone. Standings and Rules are sections of the home page.
const links = [
  { href: '/#standings', label: 'Standings' },
  { href: '/#rules', label: 'Rules' },
  { href: '/grid', label: 'Pick grid' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/sweat', label: 'Sweat board' },
]

const SHARED_PAGES = '/grid /schedule'

function isCurrent(path: string, href: string): boolean {
  if (href.startsWith('/#')) return false
  if (href === '/sweat') return path === '/sweat' || path === '/live'
  return path === href || path.startsWith(`${href}/`)
}

// The header's one action, from where the visitor's entry stands.
function actionFor(viewer: Viewer | undefined): { href: string; label: string } | null | undefined {
  if (!viewer) return undefined // still finding out
  if (!viewer.name) return { href: '/login', label: 'Log in' }
  const byState: Record<PickState, { href: string; label: string } | null> = {
    open: { href: '/pick', label: 'Make your pick' },
    submitted: { href: '/pick', label: 'Change pick' },
    partial: { href: '/pick', label: 'Finish your picks' },
    locked: { href: '/sweat', label: 'View picks' },
    eliminated: { href: '/sweat', label: 'View picks' },
    none: null,
  }
  return viewer.pick ? byState[viewer.pick] : undefined
}

export default function SiteHeader({
  signupsClosed,
  mode,
  seasonYear,
  account,
  pick,
  hideAction = false,
  countdown,
}: {
  signupsClosed?: boolean // when the page read it; otherwise the header asks
  mode?: CompetitionMode
  seasonYear?: number | null
  // The signed-in name when the page read the session (null: signed out).
  // Left out on pages built ahead for everyone; the header then asks.
  account?: string | null
  pick?: PickState
  // The page shows the same action itself (Today's entry strip).
  hideAction?: boolean
  // Waiting for March: the pool pages are closed, so the header links only to the home page's sections.
  countdown?: boolean
}) {
  const scope = usePoolMode()
  const last = useRememberedMode()
  const knownMode = mode ?? scope.mode
  const knownYear = seasonYear ?? scope.seasonYear
  const waiting = countdown ?? scope.countdown ?? (knownMode ? false : last.countdown ?? false)
  // Loading screens know nothing yet; they borrow the last page's colors.
  const shownMode = knownMode ?? last.mode
  useEffect(() => {
    if (knownMode) rememberMode(knownMode, knownYear, waiting)
  }, [knownMode, knownYear, waiting])
  const viewer = useViewer(account === undefined ? undefined : { name: account, pick, signupsClosed })
  const path = usePathname() ?? '/'
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useEased(menuOpen, 'clip-path')
  const theme = themeStyle(shownMode)

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [menuOpen])

  // On a phone the links only exist once the menu is open. The two pages that
  // are the same for everyone are fetched ahead anyway (a computer's visible
  // links already do this), so they open at once.
  usePagesAhead(waiting ? '' : SHARED_PAGES, 1_500)

  // Phone menu: closes itself when any link in it is followed.
  const closeOnLink = (event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest('a')) setMenuOpen(false)
  }

  const signedIn = !!viewer?.name
  const found = actionFor(viewer)
  const action = found && !hideAction && found.href !== path ? found : null
  const closed = signupsClosed ?? viewer?.signupsClosed ?? true
  const pages = waiting ? links.filter((link) => link.href.startsWith('/#')) : links
  const join = viewer && !signedIn && !closed
    ? <Link href="/signup" aria-current={path === '/signup' ? 'page' : undefined}>Join the pool</Link>
    : null
  const logout = signedIn ? <LogoutButton /> : null

  return (
    <header className={s.header} style={theme}>
      <div className={s.headerInner}>
        {/* Already home, the page stays as it is, so the menu has to close itself. */}
        <Link className={s.brand} href="/" aria-label="Pick and Pray, home" onClick={() => setMenuOpen(false)}>
          <BrandMark />
          <span className={s.brandName}>Pick and Pray</span>
        </Link>
        <nav className={s.nav} aria-label="Pool">
          {pages.map((link) => (
            <Link key={link.href} href={link.href} aria-current={isCurrent(path, link.href) ? 'page' : undefined}>
              {link.label}
            </Link>
          ))}
          {join}
          {logout}
        </nav>
        {action
          ? <Link className={s.headerAction} href={action.href}>{action.label}</Link>
          : found === undefined && !hideAction
            ? <span className={`${s.headerAction} ${s.headerActionPending}`} aria-hidden="true" />
            : null}
        <button
          type="button"
          className={s.menuButton}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="site-menu"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <span /><span /><span />
        </button>
      </div>
      {menu.shown && (
        <nav {...menu.panel} id="site-menu" className={s.siteMenu} aria-label="Menu" onClick={closeOnLink}>
          {signedIn && <div className={s.siteMenuName}>Signed in as {viewer?.name}</div>}
          {pages.map((link) => (
            <Link key={link.href} href={link.href} aria-current={isCurrent(path, link.href) ? 'page' : undefined}>
              {link.label}
            </Link>
          ))}
          {join}
          {logout}
        </nav>
      )}
    </header>
  )
}
