import { NextResponse } from 'next/server'
import { getContestUpdate } from '@/lib/contestUpdate'
import { isTestMode } from '@/lib/testMode'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const sandbox = url.search === '?sandbox=1' && await isTestMode()
  if (url.search && !sandbox) {
    url.search = ''
    return NextResponse.redirect(url, { status: 307, headers: { 'Cache-Control': 'private, no-store' } })
  }

  const update = await getContestUpdate(sandbox)
  if (!update) return NextResponse.json(null, { headers: { 'Cache-Control': 'no-store' } })
  const secondsToLock = update.nextLock ? (Date.parse(update.nextLock) - Date.now()) / 1_000 : Infinity
  const cdn = Math.max(1, Math.floor(Math.min(update.busy ? 25 : 120, secondsToLock)))
  const headers = { 'Cache-Control': sandbox ? 'private, no-store' : `public, max-age=0, s-maxage=${cdn}` }
  return NextResponse.json(update, { headers })
}
