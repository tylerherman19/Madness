import { pathToFileURL } from 'node:url'

const dashboard = 'https://vercel.com/march14/~/usage/vercel-functions-fluid-cpu-duration?view=Projects'
const supabaseOrigin = 'https://ugyimdqnyanmxayhdvje.supabase.co'

function minutes(input, label) {
  const text = String(input ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(text) || !Number.isFinite(Number(text))) {
    throw new Error(`Enter ${label} as a nonnegative number of CPU minutes.`)
  }
  return Number(text)
}

export function evaluateBudget(rollingInput, projectedInput) {
  const rolling = minutes(rollingInput, 'rolling usage')
  const projected = String(projectedInput ?? '').trim() === '' ? null : minutes(projectedInput, 'projected usage')
  return {
    rolling,
    projected,
    warning: rolling >= 120 || (projected !== null && projected >= 240),
    conserve: rolling >= 180 ? true : rolling < 120 && projected !== null && projected < 180 ? false : null,
  }
}

export async function updateCpuMode(mode, env, request = fetch) {
  if (mode === null) return
  const url = new URL(env.SUPABASE_URL)
  if (url.origin !== supabaseOrigin || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('The budget check is restricted to the Madness production database.')
  }
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('The existing Supabase service role secret is required to change CPU mode.')
  const response = await request(`${supabaseOrigin}/rest/v1/rpc/set_madness_cpu_conserve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify({ p_enabled: mode }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok || await response.json() !== mode) throw new Error('The CPU mode change could not be verified.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = evaluateBudget(process.env.ROLLING_CPU_MINUTES, process.env.PROJECTED_CPU_MINUTES)
    console.log(`Rolling Active CPU: ${result.rolling} of 240 minutes. Source: ${dashboard}`)
    if (result.projected !== null) console.log(`Projected 30-day usage: ${result.projected} minutes.`)
    if (result.warning) console.log('::warning::Madness reached the Active CPU warning threshold. Review the Vercel dashboard.')
    await updateCpuMode(result.conserve, process.env)
    if (result.conserve !== null) console.log(`Optional scheduler work conservation: ${result.conserve ? 'on' : 'off'}.`)
    if (result.warning) process.exitCode = 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not check the Active CPU budget.')
    process.exitCode = 1
  }
}
