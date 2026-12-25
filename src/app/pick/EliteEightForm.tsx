'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useViewerTimeZone } from '@/app/components/LocalTime'
import TeamLogo from '@/app/components/TeamLogo'
import { formatClock } from '@/lib/deadline'
import { brandFor, type TeamBrandDirectory } from '@/lib/teamBrand'
import { pairRequest, sameTeams } from '@/lib/elitePair'
import type { GameRow, SavedPick } from './PickForm'
import s from '@/app/components/pp.module.css'

const rule = 'New for 2027: Choose two teams from either day of the Elite Eight. Submit both before Saturday’s first tip.'

const teamsOf = (picks: SavedPick[]) => picks.map((pick) => pick.team)
const versionOf = (picks: SavedPick[]) => picks.map((pick) => `${pick.id}/${pick.team}/${pick.updatedAt}`).sort().join()

export default function EliteEightForm({ gameRows, savedPicks, locked: serverLocked, resultPending, teamBrands, serverNow }: {
  gameRows: GameRow[]; savedPicks: SavedPick[]; locked: boolean; resultPending: boolean; teamBrands: TeamBrandDirectory; serverNow: string
}) {
  const router = useRouter()
  const zone = useViewerTimeZone()
  const [saved, setSaved] = useState(savedPicks)
  const [selected, setSelected] = useState(() => teamsOf(savedPicks))
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const [clockLocked, setClockLocked] = useState(false)
  const request = useRef<string | null>(null)
  const name = (team: string) => brandFor(team, teamBrands).name
  const names = (teams: string[]) => teams.map(name).join(' and ')

  // The page refreshes while this form stays open (at the lock, on focus, when
  // the contest changes). Take over what the server has saved each time that
  // changes: auto-assigned picks, or an edit made on another device.
  const serverVersion = versionOf(savedPicks)
  const [seenVersion, setSeenVersion] = useState(serverVersion)
  if (serverVersion !== seenVersion && !busy) {
    setSeenVersion(serverVersion)
    if (serverVersion !== versionOf(saved)) {
      const before = teamsOf(saved)
      const now = teamsOf(savedPicks)
      setSaved(savedPicks)
      if (sameTeams(selected, before)) setSelected(now)
      if (uncertain) {
        setUncertain(false)
        setError(!sameTeams(selected, now))
        setMessage(sameTeams(selected, now) ? `Both picks saved: ${names(now)}.` : `Your last change was not saved. Your saved picks are ${names(now)}.`)
      } else if (!serverLocked && !sameTeams(selected, before) && !sameTeams(selected, now) && now.length) {
        setError(true)
        setMessage(`Your saved picks were changed somewhere else to ${names(now)}. The teams selected here are not saved yet.`)
      }
    }
  }
  const games = [...gameRows].sort((a, b) => a.kickoff.localeCompare(b.kickoff))
  const lockedAt = games[0]?.deadline
  const locked = serverLocked || clockLocked
  useEffect(() => {
    if (!lockedAt || serverLocked) return
    // A fast device clock must never disable a pick before the server deadline.
    const wait = Math.max(0, Date.parse(lockedAt) - Date.parse(serverNow))
    if (wait >= 2 ** 31 - 1) return
    const timer = window.setTimeout(() => setClockLocked(true), wait)
    return () => window.clearTimeout(timer)
  }, [lockedAt, serverLocked, serverNow])
  // Once locked, only what is saved counts; anything else was too late.
  const shown = locked ? teamsOf(saved) : selected
  const tooLate = locked && !uncertain ? selected.filter((team) => !teamsOf(saved).includes(team)) : []
  const changed = saved.length !== 2 || !sameTeams(selected, teamsOf(saved))
  // An unconfirmed save can be retried even after the lock: the same request
  // returns its receipt if it was accepted in time.
  const disabled = busy || (!uncertain && (selected.length !== 2 || locked || resultPending || !changed))
  const showHint = selected.length !== 2 && !locked

  function toggle(team: string) {
    if (busy || uncertain || locked) return
    setSelected(current => current.includes(team) ? current.filter(t => t !== team) :
      current.length === 2 ? current : [...current, team])
    setMessage('')
    request.current = null
  }

  async function submit() {
    if (disabled) return
    const picks = pairRequest(selected, saved, games.flatMap(g => g.slateId ? [{ slateId: g.slateId, teams: [g.home.team, g.away.team] }] : []))
    if (!picks) {
      setError(true)
      setMessage('The schedule has changed. Refresh, then choose your two teams again.')
      return
    }
    request.current ??= crypto.randomUUID()
    setBusy(true)
    setError(false)
    try {
      const response = await fetch('/api/picks/elite-eight', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: request.current, picks }),
        signal: AbortSignal.timeout(12000),
      })
      const result = await response.json()
      if (response.status >= 500) throw new Error('Save not confirmed')
      if (!response.ok) {
        setError(true)
        setMessage(result.error ?? 'Neither pick was saved.')
        setUncertain(false)
        request.current = null
        // Whatever the refusal was, show what is saved now, so the next try
        // starts from it.
        router.refresh()
        return
      }
      const next: SavedPick[] = result.picks.map((p: { id: string; slate_id: string; team: string; updated_at: string }) =>
        ({ id: p.id, team: p.team, slateId: p.slate_id, updatedAt: p.updated_at, editable: true, autoAssigned: false }))
      setSaved(next)
      setUncertain(false)
      request.current = null
      setMessage(`Both picks saved: ${names(teamsOf(next))}.`)
      // Keep the receipt visible; the next navigation fetches fresh standings.
    } catch {
      setError(true)
      setUncertain(true)
      setMessage('Couldn’t confirm the save. Retry these same two picks to check the receipt.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <p className={s.kicker}>March 27–28, 2027</p>
    <h1 className={s.title}>Elite Eight picks</h1>
    <p className={s.notice}>{rule} Both teams must win for you to advance.</p>
    {lockedAt && <p className={s.availLine}><b>Saturday deadline:</b> {formatClock(lockedAt, zone)}</p>}
    {tooLate.length > 0 && <p className={s.alert} role="alert">Picks locked before you submitted. {names(tooLate)} {tooLate.length === 1 ? 'was' : 'were'} not saved.</p>}
    {locked && <p className={s.notice}>{saved.length === 2 ? `Your two picks are locked: ${names(shown)}.${saved.some(p => p.autoAssigned) ? ' They were assigned to you at the deadline.' : ''}` : 'Picks are closed or the full Elite Eight schedule is still being confirmed.'}</p>}
    {resultPending && !locked && <p className={s.notice}>We’re waiting for your previous win to be confirmed before you can submit.</p>}
    <div className={s.pickGrid} role="group" aria-label="Elite Eight teams">
      {games.map(game => <div className={s.pickGame} key={game.gameId}>
        <p className={s.pickMeta}><b>{new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long' }).format(new Date(game.kickoff))} · {formatClock(game.kickoff, zone)}</b></p>
        {[game.away, game.home].map(side => <button type="button" key={side.team} className={s.teamBtn}
          data-state={shown.includes(side.team) ? 'selected' : side.used ? 'used' : undefined}
          aria-pressed={shown.includes(side.team)} disabled={busy || uncertain || locked || side.used || (!selected.includes(side.team) && selected.length === 2)}
          onClick={() => toggle(side.team)}>
          <span className={s.teamTag}>{side.seed}</span><TeamLogo team={side.team} brands={teamBrands} size={26}/>
          <span className={s.teamName}>{name(side.team)}</span>
        </button>)}
      </div>)}
    </div>
    <div className={s.eliteActions}>
      <p aria-live="polite"><b>{shown.length} of 2 {locked ? 'saved' : 'selected'}</b>{shown.length ? `: ${names(shown)}` : ''}</p>
      {locked && !uncertain ? <Link className={`${s.cta} ${s.ctaQuiet}`} href="/sweat">View picks</Link> : <span className={s.eliteSubmit} data-hint={showHint} tabIndex={showHint ? 0 : undefined} aria-describedby={showHint ? 'elite-submit-hint' : undefined}>
        <button className={s.cta} type="button" disabled={disabled} onClick={() => void submit()}>
          {busy ? 'Saving both picks…' : uncertain ? 'Retry both picks' : saved.length ? 'Save both picks' : 'Submit both picks'}
        </button>
        {showHint && <span className={s.eliteTip} id="elite-submit-hint" role="tooltip">{rule}</span>}
      </span>}
    </div>
    {message && <p className={error ? s.alert : s.notice} role={error ? 'alert' : 'status'}>{message}</p>}
  </>
}
