'use client'

import { useState } from 'react'

export default function JoinSandbox() {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  async function join() {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token')
    if (!token) {
      setError('Open the complete invite link from the organizer.')
      return
    }

    setWorking(true)
    setError('')
    try {
      const response = await fetch('/api/test-mode/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (response.ok) {
        window.location.replace('/')
      } else {
        const result = await response.json().catch(() => null)
        setError(result?.error || 'Could not join Testing Mode.')
      }
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
      <button className="btn-primary px-4 py-2" type="button" disabled={working} onClick={join}>
        {working ? 'Joining…' : 'Enter Testing Mode'}
      </button>
      {error && <p className="mt-3" role="alert">{error}</p>}
    </>
  )
}
