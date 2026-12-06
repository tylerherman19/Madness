import { NextRequest, NextResponse } from 'next/server'
import { readJsonObject, requireAdmin } from '@/lib/api'
import { adminSessionId } from '@/lib/session'
import { getDb, isTestMode } from '@/lib/testMode'
import { isReservedTestEmail } from '@/lib/signupValidation'
import { hashResetToken, newResetToken, resetLinkUrl, RESET_LINK_MINUTES, unknownAccountHash } from '@/lib/password'
import { parsePlayerCsv, PlayerCsvError } from '@/lib/playerImportCsv'
import { logAudit } from '@/lib/audit'
import { serverError } from '@/lib/alerts'
import { revalidateContest } from '@/lib/revalidateContest'
import { siteUrl } from '@/lib/site'

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  try {
    const body = await readJsonObject(req)
    if (typeof body?.csv !== 'string') return NextResponse.json({ error: 'No CSV provided' }, { status: 400 })

    const rows = parsePlayerCsv(body.csv)
    const [db, testMode, actor, unusableHash] = await Promise.all([
      getDb(), isTestMode(), adminSessionId(), unknownAccountHash(),
    ])
    const expiresAt = new Date(Date.now() + RESET_LINK_MINUTES * 60_000).toISOString()
    const origin = process.env.NEXT_PUBLIC_APP_URL ? siteUrl : req.nextUrl.origin
    const setupLinks: { fullName: string; email: string; resetUrl: string }[] = []
    const errors: string[] = []
    let skipped = 0

    for (const [index, fields] of rows.entries()) {
      const [fullName, phone, address, venmo, paid] = fields
      if (fields.length !== 5 || !fullName || fullName.length > 80 ||
          !address || address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ||
          phone.length > 20 || venmo.length > 50) {
        errors.push(`Record ${index + 2}: check the name, contact fields and number of columns.`)
        continue
      }
      const email = address.toLowerCase()
      if (!testMode && isReservedTestEmail(email)) {
        errors.push(`Record ${index + 2}: the email domain is reserved for test accounts.`)
        continue
      }
      const token = newResetToken()
      const { data, error } = await db.rpc('import_player_for_setup', {
        p_name: fullName, p_email: email, p_phone: phone, p_venmo: venmo,
        p_paid: ['1', 'yes', 'true'].includes(paid.toLowerCase()),
        p_unusable_hash: unusableHash, p_token_hash: hashResetToken(token), p_expires: expiresAt, p_actor: actor,
      })
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        return NextResponse.json({ error: 'Player import requires the admin entry safety migration.' }, { status: 503 })
      }
      if (data === 'created') {
        setupLinks.push({ fullName, email, resetUrl: resetLinkUrl(origin, token) })
      } else if (data === 'duplicate') {
        skipped++
      } else {
        errors.push(`Record ${index + 2}: could not create a player and setup link.`)
      }
    }

    if (setupLinks.length) revalidateContest()
    await logAudit(db, {
      event_type: 'players-imported',
      actor: 'admin',
      message: `Admin imported ${setupLinks.length} player(s)`,
      details: { created: setupLinks.length, skipped, errors: errors.length },
    })
    return NextResponse.json({ count: setupLinks.length, skipped, errors, setupLinks, expiresAt }, {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    if (error instanceof PlayerCsvError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return serverError('api/import', error, 'Could not import players.')
  }
}
