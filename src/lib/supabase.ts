import 'server-only'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { demoMode } from './demo/mode'

// Lazy singleton per schema — only creates the client when first called, so
// build-time evaluation of this module doesn't fail without env vars set.
function lazySupabase(schema: string): SupabaseClient {
  let client: SupabaseClient | null = null
  return new Proxy({} as SupabaseClient, {
    get(_target, prop) {
      if (!client && demoMode()) {
        // The demo has no database: its own code answers every request, and
        // this address, which cannot exist, is never contacted.
        client = createClient('https://demo.invalid', 'demo', {
          auth: { persistSession: false },
          global: { fetch: async (input, init) => (await import('./demo/database')).demoFetch(input, init) },
        }) as unknown as SupabaseClient
      }
      if (!client) {
        if(process.env.VERCEL_ENV==='preview'&&process.env.PREVIEW_DATABASE_CONFIRMED!=='true')throw new Error('Configure and confirm an isolated preview database before accessing contest data')
        const url = process.env.SUPABASE_URL
        const key = process.env.SUPABASE_SERVICE_ROLE_KEY
        if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')
        // Cast away the schema-name generic: both schemas expose identical tables
        client = createClient(url, key, {
          auth: { persistSession: false },
          global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) }) },
          db: { schema },
        }) as unknown as SupabaseClient
      }
      const value = (client as unknown as Record<string, unknown>)[prop as string]
      return typeof value === 'function' ? value.bind(client) : value
    },
  })
}

// Production data (public schema). Import this directly only for things that
// must always hit production (rate limits, cron entry points); everything
// request-scoped should go through getDb() in lib/testMode.ts instead.
export const supabase = lazySupabase('public')

// Testing sandbox — a mirrored table set in the `sandbox` schema
// (supabase/migrations/004_testing_sandbox.sql). Only ever served to browsers
// carrying the signed test-mode cookie.
export const sandboxSupabase = lazySupabase('sandbox')
