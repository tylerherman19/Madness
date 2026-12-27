'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

// Backup for the automatic opening on March 17 and 18.
export default function OpenMarch() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  async function open() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/open-march', { method: 'POST' })
      const data = await res.json()
      setMessage(res.ok ? { ok: true, text: 'March Madness is open. Players can pick now.' } : { ok: false, text: data.error || 'That did not work. Nothing was changed.' })
      if (res.ok) router.refresh()
    } catch { setMessage({ ok: false, text: 'Could not reach the server. Refresh to check before trying again.' }) }
    finally { setBusy(false) }
  }
  return (
    <div className="mt-4">
      <button type="button" onClick={open} disabled={busy} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink hover:bg-line disabled:opacity-60">
        {busy ? 'Checking…' : 'Check March 18 and open now'}
      </button>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${message.ok ? 'text-success' : 'text-warning'}`}>{message.text}</p>}
    </div>
  )
}
