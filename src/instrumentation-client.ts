import { forgetArrivalHash, takeArrivalHash } from '@/lib/arrivalHash'

// Runs before Next reads the address.
takeArrivalHash()

export function onRouterTransitionStart() {
  forgetArrivalHash()
}
