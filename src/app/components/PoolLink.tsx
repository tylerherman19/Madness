'use client'

import { useEffect, useState, type ComponentProps } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { lastSandboxMode } from './LiveTicker'
import { warmSweatFeed } from './useSweatFeed'

// How long a link keeps asking for its whole page once the visitor goes for it.
const WANTED_MS = 5_000

const savesData = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

// Loads pages that are the same for everyone, once, `after` milliseconds from
// now, unless the visitor asked their browser to save data. (Of a page built
// per visitor this fetches only the loading screen; see `ahead` below.)
export function usePagesAhead(hrefs: string, after: number) {
  const router = useRouter()
  useEffect(() => {
    if (savesData()) return
    const timer = window.setTimeout(() => { for (const href of hrefs.split(' ').filter(Boolean)) router.prefetch(href) }, after)
    return () => window.clearTimeout(timer)
  }, [hrefs, after, router])
}

// A link that loads the whole next page as soon as the visitor goes for it
// (pointer over it, finger down on it, keyboard focus) rather than on the
// click. Until then only the page's loading screen is fetched, so pages that
// are built per visitor are not rendered for every link on the screen. `ahead`
// is for the one link most visitors will follow: its page is loaded that many
// milliseconds after the link appears.
export default function PoolLink({ ahead, onPointerEnter, onTouchStart, onFocus, ...props }: ComponentProps<typeof Link> & { ahead?: number }) {
  const [wanted, setWanted] = useState(false)
  useEffect(() => {
    if (ahead === undefined || savesData()) return
    const timer = window.setTimeout(() => setWanted(true), ahead)
    return () => window.clearTimeout(timer)
  }, [ahead])
  // Next fetches a wanted page again whenever the browser's copies are
  // cleared, so stop wanting it once it has had time to arrive.
  useEffect(() => {
    if (!wanted) return
    const timer = window.setTimeout(() => setWanted(false), WANTED_MS)
    return () => window.clearTimeout(timer)
  }, [wanted])
  const want = () => {
    setWanted(true)
    // The sweat board's scores come from their own feed; ask for both together.
    const sandbox = lastSandboxMode()
    if (props.href === '/sweat' && sandbox !== undefined) warmSweatFeed(sandbox)
  }
  return (
    <Link
      {...props}
      prefetch={wanted ? true : null}
      onPointerEnter={(event) => { want(); onPointerEnter?.(event) }}
      onTouchStart={(event) => { want(); onTouchStart?.(event) }}
      onFocus={(event) => { want(); onFocus?.(event) }}
    />
  )
}
