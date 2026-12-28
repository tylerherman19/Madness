'use client'

import { useState, type TransitionEvent } from 'react'

// Keeps something on the page while it eases shut, then takes it away. The
// movement is in the stylesheet, on `property`, and runs off data-open. Closed
// things are not left in the page: every link in one would be fetched ahead.
export function useEased(open: boolean, property: 'clip-path' | 'grid-template-rows') {
  const [shown, setShown] = useState(open)
  if (open && !shown) setShown(true)
  return {
    shown: open || shown,
    panel: {
      'data-open': open,
      inert: !open, // takes no taps on its way out
      onTransitionEnd: (event: TransitionEvent) => {
        if (!open && event.target === event.currentTarget && event.propertyName === property) setShown(false)
      },
    },
  }
}
