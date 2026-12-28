import type { NextConfig } from 'next'

const isDev = process.env.NODE_ENV === 'development'
// Next.js hydration uses inline scripts; the app also uses inline style attributes.
// A nonce policy would force dynamic rendering and remove the existing ISR cache.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://a.espncdn.com https://a1.espncdn.com https://a2.espncdn.com https://a3.espncdn.com https://a4.espncdn.com",
  "font-src 'self'",
  `connect-src 'self' https://vitals.vercel-insights.com${isDev ? ' ws: wss:' : ''}`,
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ...(!isDev ? ['upgrade-insecure-requests'] : []),
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ...(!isDev ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
]

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The demo site only (docs/demo.md): the browser's side of the same switch.
  env: { NEXT_PUBLIC_DEMO_MODE: process.env.DEMO_MODE === 'true' ? 'true' : '' },
  // Going back to a page seen in the last 30 seconds shows it at once. Saving a
  // pick or logging in or out clears these copies (router.refresh). Pages
  // fetched ahead of the click are kept longer (Next's 5 minutes), so every
  // page also replaces an old copy as soon as it is shown: see FreshCopy for
  // the visitor's own picks and ContestRefresh for the contest.
  experimental: { staleTimes: { dynamic: 30 } },
  // The demo's players are made up, so search engines are asked not to list it.
  async headers() {
    const demo = process.env.DEMO_MODE === 'true' ? [{ key: 'X-Robots-Tag', value: 'noindex' }] : []
    return [{ source: '/(.*)', headers: [...securityHeaders, ...demo] }]
  },
}
export default nextConfig
