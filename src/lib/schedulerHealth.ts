import 'server-only'
import { NextResponse } from 'next/server'
import { supabase } from './supabase'

type SchedulerHealth = { enabled: boolean; overdue: string[] }

export async function getSchedulerHealth(): Promise<SchedulerHealth | null> {
  const { data, error } = await supabase.rpc('madness_scheduler_health')
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return null
    throw error
  }
  if (typeof data?.enabled !== 'boolean' || !Array.isArray(data.overdue)) {
    throw new Error('Invalid scheduler health response')
  }
  return data
}

// Existing Vercel GET schedules are safe during deployment and become no-ops at cutover.
// Explicit administrator POST actions do not use this dispatch guard.
export async function legacyCronResponse(): Promise<NextResponse | null> {
  try {
    const scheduler = await getSchedulerHealth()
    return scheduler?.enabled ? NextResponse.json({ ok: true, skipped: 'due-work-scheduler' }) : null
  } catch (error) {
    console.error('Unable to verify the active Madness scheduler', error)
    return NextResponse.json({ ok: false, error: 'Could not verify the active scheduler' }, { status: 503 })
  }
}
