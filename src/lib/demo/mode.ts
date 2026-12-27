// The roadshow demo: the same app, deployed as its own Vercel project with
// DEMO_MODE=true (docs/demo.md). It has no database, no keys and no scheduled
// work. Every read is answered from ./data.json by ./database.ts, and the only
// thing a visitor can change is their own next pick, kept in their own browser.
// DEMO_MODE is never set on the real site.
export const demoMode = () => process.env.DEMO_MODE === 'true'

export const DEMO_ADMIN_EMAIL = 'test@pickandpray.org'

export const DEMO_NOT_SAVED = 'This is a demo, so changes here are not saved.'

// The only requests that may do something in the demo; the proxy turns away
// every other change. The pick is kept in the visitor's own browser.
export const DEMO_WRITES = new Set(['/api/auth/login', '/api/auth/logout', '/api/picks'])
