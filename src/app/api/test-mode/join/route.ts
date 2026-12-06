import { NextRequest, NextResponse } from 'next/server'
import { draftMode } from 'next/headers'
import { readJsonObject } from '@/lib/api'
import { setTestModeCookie } from '@/lib/testMode'
import { verifySandboxToken } from '@/lib/sandboxTokens'

export function GET() {
  return NextResponse.json({ error: 'Ask the organizer for a new testing invite link.' }, { status: 410 })
}

export async function POST(req: NextRequest) {
  const body = await readJsonObject(req)
  if (typeof body?.token !== 'string' || !(await verifySandboxToken(body.token, 'invite'))) {
    return NextResponse.json({ error: 'Invalid or expired testing invite link' }, { status: 403 })
  }

  const draft = await draftMode()
  await setTestModeCookie()
  draft.enable()
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
