'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { Player } from '@/types'
import { teamColor } from '@/lib/teamColors'
import Modal, { ModalSlot } from '@/app/components/Modal'
import { pickChoices, type DayGame } from '@/lib/adminPickChoices'
import { pairRequest, sameTeams, type SavedHalf } from '@/lib/elitePair'
import { longDate } from '@/lib/staleDay'

interface Props {
  players: Player[]
  activeWeekId: string | null
  activeWeekNumber: number | null
  activeDate: string | null
  dayGames: (DayGame & { slateId: string })[]
  // Elite Eight weekend: every entry needs two picks, from either day.
  elitePair: boolean
  usedTeams: Record<string, string[]>
  currentPicks: Record<string, SavedHalf[]>
  weeksSurvived: Record<string, number>
}

function actionBtn(color: 'neutral' | 'red' | 'green') {
  const c = color === 'red' ? 'var(--danger)' : color === 'green' ? 'var(--success)' : 'var(--ink)'
  return {
    borderColor: color === 'neutral' ? 'var(--line)' : c,
    color: c,
  }
}

export default function PlayersManager({ players, activeWeekId, activeWeekNumber, activeDate, dayGames, elitePair, usedTeams, currentPicks, weeksSurvived }: Props) {
  const router = useRouter()
  const [message, setMessage] = useState('')
  const [csvText, setCsvText] = useState('')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<{
    setupLinks: { fullName: string; email: string; resetUrl: string }[]
    errors: string[]
    expiresAt: string
  } | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [pickModal, setPickModal] = useState<{ player: Player; teams: string[] } | null>(null)
  const [pickReason,setPickReason]=useState('')
  const [submittingPick, setSubmittingPick] = useState(false)
  const [pickError, setPickError] = useState('')
  const [editModal, setEditModal] = useState<{ id: string; full_name: string; email: string } | null>(null)
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkWorking, setBulkWorking] = useState(false)
  const [search, setSearch] = useState('')
  const [page,setPage]=useState(0)
  const [showAdd, setShowAdd] = useState(false)
  const [newPlayer, setNewPlayer] = useState({ full_name: '', email: '', password: '' })
  const [addError, setAddError] = useState('')
  const [addingPlayer, setAddingPlayer] = useState(false)
  const [resettingPlayerId, setResettingPlayerId] = useState<string | null>(null)
  // Shown once, held only in this component's memory; closing the dialog discards it.
  const [resetLink, setResetLink] = useState<{ fullName: string; url: string; expiresAt: string; minutes: number } | null>(null)
  const [linkCopied, setLinkCopied] = useState(false)

  const query = search.trim().toLowerCase()
  const filtered = query
    ? players.filter((p) => p.full_name.toLowerCase().includes(query) || p.email.toLowerCase().includes(query))
    : players

  const shown=filtered.slice(page*50,page*50+50)
  const allIds = shown.map((p) => p.id)
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id))
  const someSelected = selected.size > 0

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    setSelected(allSelected ? new Set() : new Set(allIds))
  }

  async function bulkSetPaid(paid: boolean) {
    if (!someSelected) return
    setBulkWorking(true)
    setMessage('')
    const ids = [...selected]
    const results = await Promise.all(
      ids.map((id) =>
        fetch(`/api/players/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paid }),
        }).then((r) => r.ok, () => false)
      )
    )
    // USE-10: report what actually changed, not what was asked for.
    const done = results.filter(Boolean).length
    setMessage(`Marked ${done} player${done !== 1 ? 's' : ''} as ${paid ? 'paid' : 'unpaid'}${done < ids.length ? ` — ${ids.length - done} failed; refresh and retry those` : ''}`)
    setSelected(new Set())
    setBulkWorking(false)
    router.refresh()
  }

  async function togglePaid(playerId: string, current: boolean) {
    const res = await fetch(`/api/players/${playerId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paid: !current }),
    })
    if (res.ok) router.refresh()
    else setMessage('Failed to update')
  }

  async function requestPasswordReset(playerId: string, fullName: string) {
    if (!confirm(`Create a one-time password reset link for ${fullName}? Any earlier unused link for this player stops working.`)) return
    setResettingPlayerId(playerId)
    setMessage('')
    try {
      const res = await fetch(`/api/players/${playerId}/regen-pin`, { method: 'POST', cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (res.ok && typeof data?.resetUrl === 'string') {
        setLinkCopied(false)
        setResetLink({ fullName, url: data.resetUrl, expiresAt: data.expiresAt, minutes: data.expiresInMinutes ?? 60 })
      } else {
        setMessage(data?.error || 'Failed to create reset link')
      }
    } catch {
      setMessage('Failed to create reset link')
    } finally {
      setResettingPlayerId(null)
    }
  }

  function requestPlayerDeletion(id: string, reason: string) {
    return fetch(`/api/players/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    })
  }

  async function bulkDelete() {
    if (!someSelected) return
    const ids = [...selected]
    const reason = prompt(`Delete ${ids.length} selected entries without recorded picks? Enter a reason for the audit log.`)?.trim()
    if (!reason) return
    setBulkWorking(true)
    setMessage('')
    try {
      const results = await Promise.allSettled(ids.map(id => requestPlayerDeletion(id, reason)))
      const deleted = results.filter(result => result.status === 'fulfilled' && result.value.ok).length
      const protectedEntries = results.filter(result => result.status === 'fulfilled' && result.value.status === 409).length
      const failed = results.length - deleted - protectedEntries
      const summary = [`Deleted ${deleted}`]
      if (protectedEntries) summary.push(`${protectedEntries} kept because they have recorded picks`)
      if (failed) summary.push(`${failed} could not be deleted`)
      setMessage(summary.join('. '))
      setSelected(new Set())
      router.refresh()
    } finally {
      setBulkWorking(false)
    }
  }

  async function deletePlayer(player: Player) {
    const reason = prompt(`Delete ${player.full_name}? Entries with recorded picks are kept. Enter a reason for the audit log.`)?.trim()
    if (!reason) return
    try {
      const res = await requestPlayerDeletion(player.id, reason)
      if (res.ok) {
        setMessage(`${player.full_name} deleted`)
        setSelected((prev) => { const next = new Set(prev); next.delete(player.id); return next })
        router.refresh()
      } else {
        setMessage((await res.json().catch(() => null))?.error || 'Failed to delete player')
      }
    } catch {
      setMessage('Could not reach the server. Refresh the player list and check the entry.')
    }
  }

  async function toggleElimination(player: Player) {
    const answer = prompt(player.status === 'alive'
      ? 'Reason for elimination (shown in recap):'
      : 'Reason for restoring this player (prior losing picks will be excused):')
    if (answer === null) return
    const reason = answer.trim()
    if (!reason) { setMessage('A reason is required. No change was made.'); return }

    const res = await fetch(`/api/players/${player.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: player.status === 'eliminated' ? 'alive' : 'eliminated',
        elimination_reason: player.status === 'alive' ? reason : null,
        reason,
        elimination_slate: player.status === 'alive' ? activeWeekNumber : null,
      }),
    })
    if (res.ok) {
      setMessage(`${player.full_name} ${player.status === 'alive' ? 'eliminated' : 'restored'}`)
      router.refresh()
    } else {
      const result = await res.json()
      setMessage(result.error || 'Could not update player')
    }
  }

  async function saveEdit() {
    if (!editModal) return
    setSavingEdit(true)
    setEditError('')
    try {
      const res = await fetch(`/api/players/${editModal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: editModal.full_name.trim(), email: editModal.email.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        setMessage('Player updated')
        setEditModal(null)
        router.refresh()
      } else {
        setEditError(data.error || 'Failed to update player')
      }
    } finally {
      setSavingEdit(false)
    }
  }

  const pickSlots = elitePair ? 2 : 1
  const savedOf = (playerId: string) => currentPicks[playerId] ?? []
  const pickAction = (playerId: string) => savedOf(playerId).length ? (elitePair ? 'Change Picks' : 'Change Pick') : elitePair ? 'Submit Picks' : 'Submit Pick'
  function openPickModal(player: Player) {
    setPickError('')
    setPickReason('')
    setPickModal({ player, teams: Array.from({ length: pickSlots }, (_, i) => savedOf(player.id)[i]?.team ?? '') })
  }
  const modalSaved = pickModal ? savedOf(pickModal.player.id) : []
  const pickReady = !!pickModal && pickModal.teams.every(Boolean) && new Set(pickModal.teams).size === pickSlots &&
    dayGames.length > 0 && pickReason.trim().length >= 3 && !(elitePair && sameTeams(pickModal.teams, modalSaved.map((pick) => pick.team)))

  async function submitAdminPick() {
    if (!pickModal || !activeWeekId || !pickReady) return
    const pair = elitePair ? pairRequest(pickModal.teams, modalSaved, dayGames.map((g) => ({ slateId: g.slateId, teams: [g.home_team, g.away_team] }))) : null
    if (elitePair && !pair) { setPickError('The schedule changed. Refresh and choose again. Nothing was changed.'); return }
    setSubmittingPick(true)
    setPickError('')
    try {
      const organizer = { player_id_override: pickModal.player.id, submitted_by_admin: true, reason: pickReason }
      const res = await fetch(pair ? '/api/picks/elite-eight' : '/api/picks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pair
          ? { ...organizer, request_id: crypto.randomUUID(), picks: pair }
          : { ...organizer, slate_id: activeWeekId, team: pickModal.teams[0], pick_id: modalSaved[0]?.id, expected_version: modalSaved[0]?.updatedAt }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok) {
        setMessage(`${elitePair ? 'Picks' : 'Pick'} submitted for ${pickModal.player.full_name}: ${pickModal.teams.join(' and ')}`)
        setPickModal(null)
        router.refresh()
      } else {
        // Stay open and say why, right next to the button.
        setPickError(data?.error || 'The pick was not saved. Nothing was changed.')
      }
    } catch {
      setPickError('Could not reach the server. Nothing was changed; try again.')
    } finally {
      setSubmittingPick(false)
    }
  }

  async function handleImport() {
    if (!csvText.trim()) return
    setImporting(true)
    setMessage('')
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv: csvText }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data) {
        setMessage(`Imported ${data.count}. Skipped ${data.skipped} existing entries.`)
        setImportResult({ setupLinks: data.setupLinks, errors: data.errors, expiresAt: data.expiresAt })
        if (!data.errors.length) setCsvText('')
        router.refresh()
      } else {
        setMessage(data?.error || 'Could not import players.')
      }
    } catch {
      setMessage('Could not reach the import service. Refresh the player list before retrying.')
    } finally {
      setImporting(false)
    }
  }

  async function addPlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAddingPlayer(true)
    setAddError('')
    setMessage('')
    try {
      const res = await fetch('/api/admin/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPlayer),
      })
      const data = await res.json().catch(() => null)
      if (res.ok) {
        setMessage(`Added ${newPlayer.full_name.trim()}`)
        setNewPlayer({ full_name: '', email: '', password: '' })
        setShowAdd(false)
        router.refresh()
      } else if (data?.playerAdded) {
        setMessage(data.error)
        setNewPlayer({ full_name: '', email: '', password: '' })
        setShowAdd(false)
        router.refresh()
      } else {
        setAddError(data?.error || 'Failed to add player')
      }
    } finally {
      setAddingPlayer(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Add and import controls */}
      <div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => { setShowAdd(true); setAddError('') }}
            className="btn-primary text-sm font-semibold px-4 py-2"
          >
            Add Player
          </button>
          <button
            onClick={() => setShowImport(!showImport)}
            className="rounded-lg border px-4 py-2 text-sm font-semibold"
            style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}
          >
            Import Players from CSV
          </button>
        </div>

        {showImport && (
          <div className="card mt-4 p-4 space-y-3">
            <p className="text-sm" style={{ color: 'var(--muted)' }}>
              Paste CSV with these headers:{' '}
              <code style={{ color: 'var(--ink)' }}>Full Name, Phone, Email, Venmo, Paid</code>
              {' '}Each new entry gets a one-time link to set its password.
            </p>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Full Name,Phone,Email,Venmo,Paid&#10;John Smith,555-1234,john@example.com,@johnsmith,yes"
              rows={8}
              className="field w-full px-3 py-2 text-sm font-mono"
              style={{ color: 'var(--ink)' }}
            />
            <div className="flex gap-3">
              <button
                onClick={handleImport}
                disabled={importing || !csvText.trim()}
                className="rounded-lg px-4 py-2 text-sm font-semibold text-on-accent transition-colors disabled:opacity-50"
                style={{ background: 'var(--accent)' }}
              >
                {importing ? 'Importing…' : 'Import Players'}
              </button>
              <button
                onClick={() => setShowImport(false)}
                className="rounded-lg border px-4 py-2 text-sm"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {importResult && (importResult.setupLinks.length > 0 || importResult.errors.length > 0) && (
        <section className="card p-4 space-y-3" aria-label="CSV import results">
          {importResult.setupLinks.length > 0 && (
            <>
              <p className="text-sm">Share each setup link privately. Links expire at {new Date(importResult.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>
              <ul className="space-y-2">
                {importResult.setupLinks.map(link => (
                  <li key={link.email} className="flex flex-wrap items-center gap-3 text-sm">
                    <span>{link.fullName} ({link.email})</span>
                    <button type="button" className="underline" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link.resetUrl)
                        setMessage(`Copied setup link for ${link.fullName}.`)
                      } catch {
                        setMessage('Could not copy the link. Use the player’s Reset link action to issue another.')
                      }
                    }}>Copy setup link</button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {importResult.errors.length > 0 && (
            <ul className="space-y-1 text-sm">{importResult.errors.map(error => <li key={error}>{error}</li>)}</ul>
          )}
          <button type="button" className="underline text-sm" onClick={() => setImportResult(null)}>Clear import results</button>
        </section>
      )}

      {message && (
        <p role="status" className="text-sm font-medium" style={{ color: message.toLowerCase().includes('fail') || message.toLowerCase().includes('error') ? 'var(--danger)' : 'var(--success)' }}>
          {message}
        </p>
      )}

      {/* Bulk actions */}
      {someSelected && (
        <div className="card flex items-center gap-3 px-4 py-2.5">
          <span className="text-sm" style={{ color: 'var(--ink)' }}>{selected.size} selected</span>
          <button
            onClick={() => bulkSetPaid(true)}
            disabled={bulkWorking}
            className="pill disabled:opacity-50"
            style={{ background: 'var(--success-tint)', color: 'var(--success)' }}
          >
            Mark Paid
          </button>
          <button
            onClick={() => bulkSetPaid(false)}
            disabled={bulkWorking}
            className="pill disabled:opacity-50"
            style={{ background: 'var(--warning-tint)', color: 'var(--warning)' }}
          >
            Mark Unpaid
          </button>
          <button
            onClick={bulkDelete}
            disabled={bulkWorking}
            className="pill disabled:opacity-50"
            style={{ background: 'var(--danger-tint)', color: 'var(--danger)' }}
          >
            Delete
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="ml-auto text-xs"
            style={{ color: 'var(--muted)' }}
          >
            Clear
          </button>
        </div>
      )}

      {/* Search */}
      <div className="flex items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => {setSearch(e.target.value);setPage(0)}}
          placeholder="Search players by name or email…"
          className="field w-full max-w-sm px-3 py-2 text-sm"
          style={{ color: 'var(--ink)' }}
        />
        {query && (
          <span className="text-xs" style={{ color: 'var(--muted)' }}>
            {filtered.length} of {players.length}
          </span>
        )}
      </div>

      {/* Mobile cards */}
      <div className="xl:hidden space-y-3">
        {filtered.length === 0 && query ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No players match &ldquo;{search}&rdquo;.</p>
        ) : null}
        {shown.map((p) => {
          const picks = savedOf(p.id)
          const slates = weeksSurvived[p.id] || 0
          return (
            <div
              key={p.id}
              className="card p-4 space-y-3"
              style={selected.has(p.id) ? { borderColor: 'var(--ink)', borderWidth: 2 } : {}}
            >
              {/* Top row: checkbox + name + status */}
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={selected.has(p.id)}
                  onChange={() => toggleSelect(p.id)}
                  aria-label={`Select ${p.full_name}`}
                  className="shrink-0"
                />
                <span className="font-medium flex-1" style={{ color: 'var(--ink)' }}><a href={`/admin/players/${p.id}`}>{p.full_name}</a></span>
                <span className={`pill ${p.status === 'alive' ? 'pill-alive' : 'pill-out'}`}>
                  {p.status === 'alive' ? 'Alive' : 'Out'}
                </span>
              </div>

              {/* Second row: paid + slate pick */}
              <div className="flex items-center gap-3">
                <button
                  onClick={() => togglePaid(p.id, p.paid)}
                  className="pill"
                  style={{ background: p.paid ? 'var(--success-tint)' : 'var(--warning-tint)', color: p.paid ? 'var(--success)' : 'var(--warning)' }}
                >
                  {p.paid ? 'Paid' : 'Unpaid'}
                </button>
                {picks.length ? (
                  <span className="inline-flex flex-wrap gap-1">
                    {picks.map(({ team }) => <span key={team} className="team-chip-swatch" style={{ background: teamColor(team).primary, color: '#fff', width: 'auto', padding: '3px 8px', borderRadius: 6 }}>{team}</span>)}
                  </span>
                ) : p.status === 'alive' ? (
                  <span className="text-xs" style={{ color: 'var(--warning)' }}>pending pick</span>
                ) : null}
              </div>

              {/* Third row: slates survived */}
              <p className="text-xs" style={{ color: 'var(--muted)' }}>{slates > 0 ? `${slates} slate${slates !== 1 ? 's' : ''} survived` : 'No slates survived'}</p>

              {/* Bottom row: actions */}
              <div className="flex gap-2 flex-wrap">
                <button
                  onClick={() => { setEditModal({ id: p.id, full_name: p.full_name, email: p.email }); setEditError('') }}
                  className="rounded border px-2 py-1 text-xs"
                  style={actionBtn('neutral')}
                >
                  Edit
                </button>
                <button
                  onClick={() => requestPasswordReset(p.id, p.full_name)}
                  disabled={resettingPlayerId === p.id}
                  className="rounded border px-2 py-1 text-xs"
                  style={actionBtn('neutral')}
                >
                  {resettingPlayerId === p.id ? 'Creating link…' : 'Reset Link'}
                </button>
                <button
                  onClick={() => toggleElimination(p)}
                  className="rounded border px-2 py-1 text-xs"
                  style={actionBtn(p.status === 'alive' ? 'red' : 'green')}
                >
                  {p.status === 'alive' ? 'Eliminate' : 'Restore'}
                </button>
                {activeWeekId && p.status === 'alive' && (
                  <button
                    onClick={() => openPickModal(p)}
                    className="rounded border px-2 py-1 text-xs"
                    style={actionBtn('neutral')}
                  >
                    {pickAction(p.id)}
                  </button>
                )}
                <button
                  onClick={() => deletePlayer(p)}
                  className="rounded border px-2 py-1 text-xs"
                  style={actionBtn('red')}
                >
                  Delete
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Players table */}
      <div className="hidden xl:block card overflow-x-auto p-0 admin-players-table">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--surface-sunken)', borderBottom: '1px solid var(--line)' }} className="text-left">
              <th className="px-4 py-3">
                <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Select all players" />
              </th>
              <th className="px-4 py-3 eyebrow">Name</th>
              <th className="px-4 py-3 eyebrow">Status</th>
              <th className="px-4 py-3 eyebrow">Survived</th>
              <th className="px-4 py-3 eyebrow">This Slate</th>
              <th className="px-4 py-3 eyebrow">Paid</th>
              <th className="px-4 py-3 eyebrow">Email</th>
              <th className="px-4 py-3 eyebrow">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && query && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-sm" style={{ color: 'var(--muted)' }}>
                  No players match &ldquo;{search}&rdquo;.
                </td>
              </tr>
            )}
            {shown.map((p) => {
              const picks = savedOf(p.id)
              const slates = weeksSurvived[p.id] || 0
              return (
                <tr
                  key={p.id}
                  className="row-hover"
                  style={{
                    borderBottom: '1px solid var(--line)',
                    background: selected.has(p.id) ? 'var(--accent-tint)' : p.status === 'eliminated' ? 'var(--surface-sunken)' : 'transparent',
                  }}
                >
                  <td className="px-4 py-3">
                    <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSelect(p.id)} aria-label={`Select ${p.full_name}`} />
                  </td>
                  <td className="px-4 py-3 font-medium" style={{ color: 'var(--ink)' }}>{p.full_name}</td>
                  <td className="px-4 py-3">
                    <span className={`pill ${p.status === 'alive' ? 'pill-alive' : 'pill-out'}`}>
                      {p.status === 'alive' ? 'Alive' : 'Out'}
                    </span>
                  </td>
                  <td className="px-4 py-3 tnum" style={{ color: 'var(--muted)' }}>{slates}</td>
                  <td className="px-4 py-3">
                    {picks.length ? (
                      <span className="inline-flex flex-wrap gap-1">
                        {picks.map(({ team }) => <span key={team} className="team-chip-swatch" style={{ background: teamColor(team).primary, color: '#fff', width: 'auto', padding: '3px 8px', borderRadius: 6 }}>{team}</span>)}
                      </span>
                    ) : p.status === 'alive' ? (
                      <span className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>pending</span>
                    ) : (
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => togglePaid(p.id, p.paid)}
                      className="pill"
                      style={{ background: p.paid ? 'var(--success-tint)' : 'var(--warning-tint)', color: p.paid ? 'var(--success)' : 'var(--warning)' }}
                    >
                      {p.paid ? 'Paid' : 'Unpaid'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-xs" style={{ color: 'var(--muted)' }}>{p.email}</td>
                  <td className="px-4 py-3">
                    <details><summary className="cursor-pointer text-xs font-semibold">Manage</summary>
                    <div className="flex gap-2 flex-wrap py-2">
                      <button
                        onClick={() => { setEditModal({ id: p.id, full_name: p.full_name, email: p.email }); setEditError('') }}
                        className="rounded border px-2 py-0.5 text-xs"
                        style={actionBtn('neutral')}
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => requestPasswordReset(p.id, p.full_name)}
                        disabled={resettingPlayerId === p.id}
                        className="rounded border px-2 py-0.5 text-xs"
                        style={actionBtn('neutral')}
                      >
                        {resettingPlayerId === p.id ? 'Creating link…' : 'Reset Link'}
                      </button>
                      <button
                        onClick={() => toggleElimination(p)}
                        className="rounded border px-2 py-0.5 text-xs"
                        style={actionBtn(p.status === 'alive' ? 'red' : 'green')}
                      >
                        {p.status === 'alive' ? 'Eliminate' : 'Restore'}
                      </button>
                      {activeWeekId && p.status === 'alive' && (
                        <button
                          onClick={() => openPickModal(p)}
                          className="rounded border px-2 py-0.5 text-xs"
                          style={actionBtn('neutral')}
                        >
                          {pickAction(p.id)}
                        </button>
                      )}
                      <button
                        onClick={() => deletePlayer(p)}
                        className="rounded border px-2 py-0.5 text-xs"
                        style={actionBtn('red')}
                      >
                        Delete
                      </button>
                    </div></details>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Late player signup modal */}
      <ModalSlot>{showAdd && (
        <Modal titleId="add-player-title" onClose={() => setShowAdd(false)}>
          <form onSubmit={addPlayer} className="card p-6 w-full max-w-sm space-y-4" style={{ background: 'var(--surface)' }}>
            <div>
              <h3 id="add-player-title" className="font-display text-2xl" style={{ color: 'var(--ink)' }}>Add Player</h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                This bypasses the public signup deadline. Give the player the password you set below.
              </p>
            </div>
            <div>
              <label className="eyebrow block mb-1" htmlFor="new-player-name">Full Name</label>
              <input
                id="new-player-name"
                type="text"
                value={newPlayer.full_name}
                onChange={(event) => setNewPlayer({ ...newPlayer, full_name: event.target.value })}
                className="field w-full px-3 py-2 text-sm"
                style={{ color: 'var(--ink)' }}
                autoFocus
                required
                maxLength={80}
              />
            </div>
            <div>
              <label className="eyebrow block mb-1" htmlFor="new-player-password">Temporary Password</label>
              <input
                id="new-player-password"
                type="password"
                value={newPlayer.password}
                onChange={(event) => setNewPlayer({ ...newPlayer, password: event.target.value })}
                className="field w-full px-3 py-2 text-sm"
                style={{ color: 'var(--ink)' }}
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="eyebrow block mb-1" htmlFor="new-player-email">Email</label>
              <input
                id="new-player-email"
                type="email"
                value={newPlayer.email}
                onChange={(event) => setNewPlayer({ ...newPlayer, email: event.target.value })}
                className="field w-full px-3 py-2 text-sm"
                style={{ color: 'var(--ink)' }}
                required
                maxLength={254}
              />
            </div>
            {addError && <p className="text-sm" style={{ color: 'var(--danger)' }}>{addError}</p>}
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={addingPlayer || !newPlayer.full_name.trim() || !newPlayer.email.trim() || newPlayer.password.length < 8}
                className="btn-primary flex-1 py-2 font-semibold disabled:opacity-50"
              >
                {addingPlayer ? 'Adding…' : 'Add Player'}
              </button>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="flex-1 rounded-lg border py-2"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}</ModalSlot>

      {/* Admin pick modal */}
      <ModalSlot>{pickModal && (
        <Modal titleId="pick-modal-title" onClose={() => setPickModal(null)}>
          <div className="card p-6 w-full max-w-sm space-y-4" style={{ background: 'var(--surface)' }}>
            <h3 id="pick-modal-title" className="font-display text-2xl" style={{ color: 'var(--ink)' }}>
              {pickAction(pickModal.player.id)} — {pickModal.player.full_name}
            </h3>
            <label>Reason for organizer entry or correction<input aria-label="Reason for organizer entry or correction" value={pickReason} onChange={e=>setPickReason(e.target.value)} maxLength={500}/></label>
            {modalSaved.length > 0 && (
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                {elitePair ? 'Current picks' : 'Current pick'}: <span className="font-mono font-bold" style={{ color: 'var(--ink)' }}>{modalSaved.map((pick) => pick.team).join(', ')}</span>
              </p>
            )}
            {activeDate && (
              <p className="text-sm font-medium" style={{ color: 'var(--ink)' }}>{elitePair ? 'Two Elite Eight picks, from Saturday or Sunday' : `Pick for ${longDate(activeDate)}`}</p>
            )}
            {(() => {
              const choices = pickChoices(dayGames, usedTeams[pickModal.player.id] ?? [], modalSaved.map((pick) => pick.team))
              if (dayGames.length === 0) {
                return <p role="status" className="text-sm" style={{ color: 'var(--warning)' }}>There are no games on this day, so there is nothing to pick. Check the schedule.</p>
              }
              return (
                <div className="space-y-3">
                  {pickModal.teams.map((team, slot) => (
                    <div key={slot}>
                      <label htmlFor={`playersmanager-team-${slot}`} className="eyebrow block mb-1">{elitePair ? `Team ${slot + 1}` : 'Team'}</label>
                      <select id={`playersmanager-team-${slot}`}
                        value={team}
                        onChange={(e) => setPickModal({ ...pickModal, teams: pickModal.teams.map((old, i) => i === slot ? e.target.value : old) })}
                        className="field w-full px-3 py-2"
                        style={{ color: 'var(--ink)' }}
                      >
                        <option value="">Select team…</option>
                        {choices.filter((c) => c.team === team || !pickModal.teams.includes(c.team)).map((c) => (
                          <option key={c.team} value={c.team}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>Only teams playing {elitePair ? 'this weekend' : 'this day'}, and not already used by this entry.</p>
                </div>
              )
            })()}
            {pickError && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{pickError}</p>}
            <div className="flex gap-3">
              <button
                onClick={submitAdminPick}
                disabled={!pickReady || submittingPick}
                className="btn-primary flex-1 py-2 font-semibold disabled:opacity-50"
              >
                {submittingPick ? 'Submitting…' : pickAction(pickModal.player.id)}
              </button>
              <button
                onClick={() => setPickModal(null)}
                className="flex-1 rounded-lg border py-2"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}</ModalSlot>

      {/* One-time reset link: shown once, never retrievable again */}
      <ModalSlot>{resetLink && (
        <Modal titleId="reset-link-title" onClose={() => setResetLink(null)}>
          <div className="card p-6 w-full max-w-sm space-y-4" style={{ background: 'var(--surface)' }}>
            <h3 id="reset-link-title" className="font-display text-2xl" style={{ color: 'var(--ink)' }}>Reset link for {resetLink.fullName}</h3>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              Send this link to {resetLink.fullName} yourself. No email is sent. It works once and expires in {resetLink.minutes} minutes
              ({new Date(resetLink.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}). It is shown only now; create a new one if it is lost.
            </p>
            <div>
              <label htmlFor="reset-link-url" className="eyebrow block mb-1">One-time reset link</label>
              <input id="reset-link-url" readOnly value={resetLink.url} onFocus={(e) => e.currentTarget.select()} className="field w-full px-3 py-2 text-xs font-mono" />
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(resetLink.url); setLinkCopied(true) } catch { setLinkCopied(false) }
                }}
                className="btn-primary flex-1 py-2 font-semibold"
              >
                {linkCopied ? 'Copied' : 'Copy link'}
              </button>
              <button
                type="button"
                onClick={() => setResetLink(null)}
                className="flex-1 rounded-lg border py-2"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                Done
              </button>
            </div>
            {linkCopied && <p role="status" className="text-xs" style={{ color: 'var(--success)' }}>Link copied to the clipboard.</p>}
          </div>
        </Modal>
      )}</ModalSlot>

      {/* Edit player modal */}
      <ModalSlot>{editModal && (
        <Modal titleId="edit-player-title" onClose={() => setEditModal(null)}>
          <div className="card p-6 w-full max-w-sm space-y-4" style={{ background: 'var(--surface)' }}>
            <h3 id="edit-player-title" className="font-display text-2xl" style={{ color: 'var(--ink)' }}>Edit Player</h3>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              Name is the login key — changing it changes what they type in to log in.
            </p>
            <div>
              <label htmlFor="playersmanager-full-name" className="eyebrow block mb-1">Full Name</label>
              <input id="playersmanager-full-name"
                type="text"
                value={editModal.full_name}
                onChange={(e) => setEditModal({ ...editModal, full_name: e.target.value })}
                className="field w-full px-3 py-2 text-sm"
                style={{ color: 'var(--ink)' }}
              />
            </div>
            <div>
              <label htmlFor="playersmanager-email" className="eyebrow block mb-1">Email</label>
              <input id="playersmanager-email"
                type="email"
                value={editModal.email}
                onChange={(e) => setEditModal({ ...editModal, email: e.target.value })}
                className="field w-full px-3 py-2 text-sm"
                style={{ color: 'var(--ink)' }}
              />
            </div>
            {editError && <p className="text-sm" style={{ color: 'var(--danger)' }}>{editError}</p>}
            <div className="flex gap-3">
              <button
                onClick={saveEdit}
                disabled={savingEdit || !editModal.full_name.trim() || !editModal.email.trim()}
                className="btn-primary flex-1 py-2 font-semibold disabled:opacity-50"
              >
                {savingEdit ? 'Saving…' : 'Save'}
              </button>
              <button
                onClick={() => setEditModal(null)}
                className="flex-1 rounded-lg border py-2"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}</ModalSlot>
      <nav aria-label="Player pages"><button onClick={()=>setPage(p=>Math.max(0,p-1))} disabled={page===0}>Previous</button> <span>{filtered.length} matching entries · page {page+1}</span> <button onClick={()=>setPage(p=>p+1)} disabled={(page+1)*50>=filtered.length}>Next</button></nav>
    </div>
  )
}
