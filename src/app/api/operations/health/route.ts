import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { automationEnabled, isProductionDeployment, outboxDeliveryEnabled, tournamentReliabilityEnabled } from '@/lib/automationConfig'
import { supabase } from '@/lib/supabase'
import { sessionSecretStatus } from '@/lib/sessionSecret'

export const dynamic = 'force-dynamic'

type LaunchHealth = {
  scheduler: { enabled: boolean; overdue: string[] } | null
  turnover: { problem: string; activeDate: string | null; expectedDate: string } | null
  jobsNeedReview: boolean
  notificationsNeedReview: boolean
  deliveryMode: 'record-only' | 'test-recipients' | 'live' | null
  gradingBackupReady: boolean
  contestUpdateReady: boolean
  entryMaintenanceReady: boolean
  pickIdentityReady: boolean
}

const headers = { 'Cache-Control': 'no-store' }

export async function GET(req: NextRequest) {
  const secret = process.env.MONITOR_SECRET
  const provided = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(provided) ||
      !timingSafeEqual(Buffer.from(secret), Buffer.from(provided))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  }

  const now = new Date().toISOString()
  const production = isProductionDeployment()
  const automation = automationEnabled()
  const sessionSecret = sessionSecretStatus()
  const problems: string[] = []
  if (production) {
    if (sessionSecret !== 'ok') problems.push('session-secret-weak')
    if ([process.env.AUTOMATION_V2_ENABLED, process.env.TOURNAMENT_RELIABILITY_ENABLED]
      .some(value => value !== undefined && value !== 'true')) {
      problems.push('legacy-flag-conflicts-with-production')
    }
  }

  try {
    const { data, error } = await supabase.rpc('madness_launch_health', { p_now: now })
    if (error || !data) {
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        problems.push('launch-schema-not-ready')
      } else {
        problems.push('operations-schema-or-database-unavailable')
      }
      return NextResponse.json({ ok: false, problems, checkedAt: now }, { status: 503, headers })
    }
    const health = data as LaunchHealth
    if (production && !health.gradingBackupReady) problems.push('pending-grading-backup-not-ready')
    if (production && !health.pickIdentityReady) problems.push('pick-identity-schema-not-ready')
    if (production && !health.entryMaintenanceReady) problems.push('entry-maintenance-schema-not-ready')
    if (production && !health.contestUpdateReady) problems.push('contest-update-schema-not-ready')
    if (health.scheduler?.enabled) {
      problems.push(...health.scheduler.overdue)
      if (!automation || !tournamentReliabilityEnabled()) problems.push('worker-disabled')
    } else if (production) {
      problems.push('scheduler-disabled')
    }
    if (health.turnover) problems.push(health.turnover.problem)
    if (automation && health.jobsNeedReview) problems.push('jobs-need-review')
    if (outboxDeliveryEnabled() && health.notificationsNeedReview) problems.push('notifications-need-review')
    if (health.deliveryMode === null) problems.push('delivery-mode-unavailable')
    if (health.deliveryMode && health.deliveryMode !== 'record-only' &&
        (!outboxDeliveryEnabled() || !process.env.RESEND_API_KEY || !process.env.RESEND_WEBHOOK_SECRET ||
         (production && health.deliveryMode === 'live' && process.env.LIVE_EMAIL_ACTIVATION_APPROVED !== 'true'))) {
      problems.push('delivery-config-mismatch')
    }
    return NextResponse.json({
      ok: problems.length === 0,
      automationEnabled: automation,
      schedulerEnabled: health.scheduler?.enabled ?? false,
      turnover: health.turnover,
      deliveryMode: health.deliveryMode,
      sessionSecret,
      checkedAt: now,
      problems,
    }, { status: problems.length ? 503 : 200, headers })
  } catch {
    problems.push('operations-schema-or-database-unavailable')
    return NextResponse.json({ ok: false, problems, checkedAt: now }, { status: 503, headers })
  }
}
