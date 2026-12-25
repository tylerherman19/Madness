'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

// How old a page may be when it is shown before it asks whether it is out of date.
export const FRESH_MS = 10_000

// For a page that shows the visitor's own picks. A copy kept from an earlier
// visit, or fetched ahead of the click, is shown at once and then replaced by a
// new one, because the pick may have changed on another device since. Only on
// arrival, so a clock that runs fast cannot make a page reload over and over.
export function useFreshCopy(builtAt: string | undefined, personal: boolean) {
  const router = useRouter()
  const checked = useRef(false)
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    // A page loaded from the address bar was built for this visit.
    if (personal && builtAt && performance.now() > FRESH_MS && Date.now() - Date.parse(builtAt) > FRESH_MS) router.refresh()
  }, [builtAt, personal, router])
}

export default function FreshCopy({ builtAt }: { builtAt: string }) {
  useFreshCopy(builtAt, true)
  return null
}
