import 'server-only'
import { cookies, draftMode } from 'next/headers'
import { connection } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase, sandboxSupabase } from './supabase'
import { demoBudget } from './demo/budget'
import { demoMode } from './demo/mode'
import { demoTime } from './demo/time'
import { signSandboxToken, verifySandboxToken, TEST_MODE_COOKIE } from './sandboxTokens'

// Testing Mode: a black-box sandbox toggled from /admin/testing. Browsers
// carrying the signed test-mode cookie get every query served from the
// `sandbox` schema; everyone else keeps hitting production untouched.
//
// The cookie rides on Next.js Draft Mode: enabling test mode also enables the
// draft bypass cookie, which makes the ISR-cached pages (/, /grid, /schedule)
// render dynamically for that browser only. That is what lets isTestMode()
// be called from cached pages without opting the whole site out of caching.

export async function isTestMode(): Promise<boolean> {
  // The demo has no sandbox. Its clock starts over every few hours, so none of
  // its pages may be a copy from an earlier visit.
  if (demoMode()) {
    await connection()
    demoBudget()
    return false
  }
  // Draft mode gates the cookie read: during static/ISR rendering it is
  // simply disabled, so this returns false without forcing the page dynamic.
  const { isEnabled } = await draftMode()
  if (!isEnabled) return false

  const cookieStore = await cookies()
  return verifySandboxToken(cookieStore.get(TEST_MODE_COOKIE)?.value, 'browser')
}

// The one place that decides which environment a request talks to.
export async function getDb(): Promise<SupabaseClient> {
  return (await isTestMode()) ? sandboxSupabase : supabase
}

// The "current time" every deadline/lock decision should use. In test mode
// this reads the sandbox's simulated clock (sandbox.clock, a singleton row
// admins can set/advance from /admin/testing) so a tester can progress
// through a slate at their own pace; a null simulated_now — or production —
// just falls through to real wall-clock time.
export async function getEffectiveNow(): Promise<Date> {
  if (demoMode()) return new Date(demoTime(Date.now()))
  if (!(await isTestMode())) return new Date()
  const { data } = await sandboxSupabase.from('clock').select('simulated_now').eq('id', true).single()
  return data?.simulated_now ? new Date(data.simulated_now) : new Date()
}

// Callable from Route Handlers only (cookie mutation). Pairs with
// draftMode().enable()/.disable() at the call site.
export async function setTestModeCookie(): Promise<void> {
  const token = await signSandboxToken('browser')

  const cookieStore = await cookies()
  // Session cookie (no expires) to match the draft-mode bypass cookie:
  // closing the browser exits the sandbox cleanly on both fronts.
  cookieStore.set(TEST_MODE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  })
}

export async function clearTestModeCookie(): Promise<void> {
  const cookieStore = await cookies()
  cookieStore.delete(TEST_MODE_COOKIE)
}

// The organizer shares the invite without sharing admin credentials.
export function createTestInviteToken(): Promise<string> {
  return signSandboxToken('invite')
}
