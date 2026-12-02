// Logs only allowlisted diagnostics. Never print authorization headers or player payloads.
const workload = process.argv[2]
const base = process.env.WORKER_BASE_URL ?? 'https://madness-cyan.vercel.app'
if (!process.env.CRON_SECRET) throw new Error('CRON_SECRET required')
if (!workload) throw new Error('Choose a workload or batch')
const query = workload === 'batch' ? '?batch=1' : workload === 'legacy' ? '' : `?workload=${encodeURIComponent(workload)}`
const response = await fetch(
  `${base}/api/cron/worker${query}`,
  {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    signal: AbortSignal.timeout(220000),
  },
)
const body = await response.json().catch(() => ({}))
const failed = Array.isArray(body.failed) ? body.failed.length : 0
const success = response.ok && body.ok === true && body.enabled !== false && failed === 0
console.log(
  JSON.stringify({
    workload,
    status: response.status,
    ok: success,
    enabled: body.enabled,
    claimed: body.claimed,
    failed,
    correlationId:
      body.correlationId ?? response.headers.get('x-correlation-id'),
    error: success
      ? undefined
      : 'Workload failed; use correlation ID and System Admin incidents',
  }),
)
if (!success) process.exitCode = 1
