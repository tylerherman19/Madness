'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import s from '@/app/components/pp.module.css'

export default function Preferences({ enabled }: { enabled: boolean }) {
  const router = useRouter()
  const [checked, setChecked] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function save() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: checked }) })
      setMessage(response.ok ? 'Saved.' : 'Could not save. Try again.')
      if (response.ok) router.refresh() // drops the copy of this page kept in the browser
    } catch { setMessage('Could not save. Check your connection and try again.') } finally { setBusy(false) }
  }
  return (
    <div className={s.authBody}>
      <label className={s.checkRow}>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        <span>Email me pick reminders and elimination notices</span>
      </label>
      <p className={s.small} style={{ marginTop: 8 }}>Password reset emails always send.</p>
      <button type="button" className={s.cta} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save preferences'}</button>
      <p role="status" className={s.small} style={{ marginTop: 8 }}>{message}</p>
    </div>
  )
}
