import { NextRequest, NextResponse } from 'next/server'
import { revalidateContest } from '@/lib/revalidateContest'
import { getDb, isTestMode } from '@/lib/testMode'
import { isReservedTestEmail } from '@/lib/signupValidation'
import { requireAdmin, isUuid, escapeIlike, adminDbMessage, readJsonObject } from '@/lib/api'
import { logAudit } from '@/lib/audit'
import { adminSessionId } from '@/lib/session'
import { serverError } from '@/lib/alerts'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const { id } = await params
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  // SEC-09: admin edits are typed before they reach the database.
  if ('paid' in body && typeof body.paid !== 'boolean') return NextResponse.json({ error: 'paid must be true or false' }, { status: 400 })
  if ('elimination_slate' in body && body.elimination_slate !== null && !(Number.isInteger(body.elimination_slate) && (body.elimination_slate as number) >= 1 && (body.elimination_slate as number) <= 10000)) {
    return NextResponse.json({ error: 'Invalid elimination day' }, { status: 400 })
  }
  if ('elimination_reason' in body && body.elimination_reason !== null && (typeof body.elimination_reason !== 'string' || body.elimination_reason.length > 300)) {
    return NextResponse.json({ error: 'Invalid elimination reason' }, { status: 400 })
  }
  if ('reason' in body && body.reason !== null && body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) {
    return NextResponse.json({ error: 'Invalid reason' }, { status: 400 })
  }
  const supabase = await getDb()

  const allowed = ['paid', 'status', 'elimination_reason', 'elimination_slate', 'full_name', 'email']
  const updates: Record<string, unknown> = {}
  for (const key of allowed) {
    if (key in body) updates[key] = body[key]
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No updatable fields provided' }, { status: 400 })
  }
  if ('status' in updates && updates.status !== 'alive' && updates.status !== 'eliminated') {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
  }

  // full_name is the login key but doesn't have to be unique — login tries
  // every same-named candidate's password (see /api/auth/login). Email stays
  // unique so each entry still has one stable contact identity.
  if ('full_name' in updates) {
    const name = typeof updates.full_name === 'string' ? updates.full_name.trim() : ''
    if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    if (name.length > 80) return NextResponse.json({ error: 'Name too long (max 80 characters)' }, { status: 400 })
    updates.full_name = name
  }
  if ('email' in updates) {
    const email = typeof updates.email === 'string' ? updates.email.trim().toLowerCase() : ''
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 })
    }
    if (isReservedTestEmail(email) && !(await isTestMode())) {
      return NextResponse.json({ error: 'That email domain is reserved for test accounts and would hide the entry from every public page.' }, { status: 400 })
    }
    const { data: byEmail } = await supabase
      .from('players')
      .select('id')
      .ilike('email', escapeIlike(email))
      .neq('id', id)
      .limit(1)
      .maybeSingle()
    if (byEmail) return NextResponse.json({ error: 'An account with that email already exists' }, { status: 409 })
    updates.email = email
  }

  const { data: previous, error: previousError } = await supabase.from('players')
    .select('full_name, email, paid, status, elimination_slate, elimination_reason').eq('id', id).single()
  if (previousError || !previous) return NextResponse.json({ error: 'Player not found' }, { status: 404 })
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if ('status' in updates && updates.status !== previous.status && !reason) {
    return NextResponse.json({ error: 'A reason is required for a status change' }, { status: 400 })
  }
  if (updates.status === 'alive' && previous.status === 'eliminated') {
    const { error } = await supabase.rpc('restore_player', { p_player_id: id, p_reason: reason, p_admin_session: await adminSessionId() })
    if (error) return serverError('api/players/restore', error, 'Could not restore player')
    revalidateContest()
    return NextResponse.json({ ok: true })
  }

  const { data: player, error } = await supabase
    .from('players')
    .update(updates)
    .eq('id', id)
    .select('full_name')
    .single()
  if (error) return serverError('api/players/[id]', error, adminDbMessage(error, 'Could not update the entry'))

  const changes = Object.entries(updates).map(([k, v]) => `${k}=${String(v)}`).join(', ')
  await logAudit(supabase, {
    event_type: 'player-updated',
    actor: 'admin',
    player_id: id,
    player_name: player?.full_name ?? null,
    message: `Admin updated ${player?.full_name ?? 'player'}: ${changes}`,
    details: { previous, changed: updates, reason: reason || null, admin_session: await adminSessionId() },
  })

  revalidateContest()
  return NextResponse.json({ ok: true })
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const { id } = await params
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }
  const body = await readJsonObject(req)
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (reason.length < 3 || reason.length > 500) {
    return NextResponse.json({ error: 'Give a reason (3–500 characters) for deleting this entry.' }, { status: 400 })
  }

  try {
    const db = await getDb()
    const { data, error } = await db.rpc('remove_unpicked_player', {
      p_player: id, p_reason: reason, p_actor: await adminSessionId(),
    })
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      return NextResponse.json({ error: 'Player deletion requires the admin entry safety migration.' }, { status: 503 })
    }
    if (error) throw error
    if (data === 'has_picks') {
      return NextResponse.json({ error: 'This entry has recorded picks. Use Eliminate to preserve its contest history.' }, { status: 409 })
    }
    if (data === 'not_found') return NextResponse.json({ error: 'Player not found' }, { status: 404 })
    if (data !== 'deleted') throw new Error('Unexpected player deletion result')
    revalidateContest()
    return NextResponse.json({ ok: true })
  } catch (error) {
    return serverError('api/players/[id]/delete', error, 'Could not delete player.')
  }
}
