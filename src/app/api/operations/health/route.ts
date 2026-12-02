import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { supabase } from '@/lib/supabase'
import { sessionSecretStatus } from '@/lib/sessionSecret'
import { centralClock, operationIsStale } from '@/lib/operationPolicy'
import { getSchedulerHealth } from '@/lib/schedulerHealth'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
 const secret = process.env.MONITOR_SECRET
 const provided = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
 if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(provided) || !timingSafeEqual(Buffer.from(secret), Buffer.from(provided))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
 try {
  const now = new Date()
  const enabled = process.env.AUTOMATION_V2_ENABLED === 'true'
  const scheduler = await getSchedulerHealth()
  const problems = scheduler?.enabled ? [...scheduler.overdue] : []
  if (scheduler?.enabled && (!enabled || process.env.TOURNAMENT_RELIABILITY_ENABLED !== 'true')) problems.push('worker-disabled')
  if (enabled && !scheduler?.enabled) {
   const workerQuery = supabase.from('operation_runs').select('last_success_at')
   const tournament = process.env.TOURNAMENT_RELIABILITY_ENABLED === 'true'
   const [worker, slate] = await Promise.all([
    (tournament ? workerQuery.eq('key', 'recurring:results') : workerQuery.like('key', 'worker:%').not('last_success_at', 'is', null).order('last_success_at', { ascending: false }).limit(1)).maybeSingle(),
    supabase.from('slates').select('slate_date').eq('is_active', true).maybeSingle(),
   ])
   if (worker.error || slate.error) throw worker.error ?? slate.error
   if (operationIsStale(worker.data?.last_success_at ?? null, now, 10)) problems.push('worker-stale')
   const clock = centralClock(now)
   if ((clock.hour > 3 || clock.hour === 3 && clock.minute >= 15) && slate.data && slate.data.slate_date < clock.date) problems.push('turnover-overdue')
  }
  const { count: failedJobs, error: jobError } = await supabase.from('operation_runs').select('key', {count:'exact',head:true}).eq('status','review')
  if (jobError) throw jobError
  if (enabled && failedJobs) problems.push('jobs-need-review')
  const { count, error: outboxError } = await supabase.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status','review').gte('attempts',6)
  if (outboxError) throw outboxError
  if (process.env.OUTBOX_DELIVERY_ENABLED === 'true' && count) problems.push('notifications-need-review')
  return NextResponse.json({ ok: !problems.length, automationEnabled: enabled, problems, sessionSecret: sessionSecretStatus(), checkedAt: now.toISOString() }, { status: problems.length ? 503 : 200, headers: { 'Cache-Control': 'no-store' } })
 } catch { return NextResponse.json({ ok: false, problems: ['operations-schema-or-database-unavailable'] }, { status: 503, headers: { 'Cache-Control': 'no-store' } }) }
}
