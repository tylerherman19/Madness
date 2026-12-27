import type { Instrumentation } from 'next'
import { readSessionSecret } from './lib/sessionSecret'

export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.VERCEL_ENV === 'production') {
    readSessionSecret()
  }
}

// Catches what route handlers don't: uncaught errors while rendering pages,
// in server actions, or in a handler with no try/catch of its own. Handled
// failures are reported at their call sites via lib/alerts.ts.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // The demo has no organizer to tell; the platform's own log keeps the error.
  if (process.env.DEMO_MODE === 'true') return

  // Test-mode browsers run against the sandbox; their crashes shouldn't land
  // in production's trail or text anyone.
  const cookie = request.headers.cookie
  const cookieHeader = Array.isArray(cookie) ? cookie.join('; ') : cookie ?? ''
  const { TEST_MODE_COOKIE, verifySandboxToken } = await import('./lib/sandboxTokens')
  const token = cookieHeader.split(';').map(part => part.trim()).find(part => part.startsWith(TEST_MODE_COOKIE + '='))
  if (await verifySandboxToken(token?.slice(TEST_MODE_COOKIE.length + 1), 'browser')) return

  const { reportFailure } = await import('./lib/alerts')
  const { supabase } = await import('./lib/supabase')
  const path = request.path.split('?')[0]
  const error = err as Error & { digest?: string }
  await reportFailure(supabase, {
    kind: 'server-error',
    source: `${context.routeType}:${context.routePath}`,
    message: `Crash on ${request.method} ${path}`,
    error,
    details: { digest: error.digest, route_type: context.routeType },
  })
}
