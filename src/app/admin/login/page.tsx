'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import BrandMark from '@/app/components/BrandMark'
import styles from './login.module.css'

export default function AdminLoginPage() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const res = await fetch('/api/auth/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Login failed')
        return
      }

      router.push('/admin')
      router.refresh()
    } catch {
      setError('Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <Link href="/" className={styles.brand} aria-label="Pick and Pray, back to the pool">
          <BrandMark size={32} tone="light" />
          <span className={styles.brandName}>Pick and Pray<small>Admin</small></span>
        </Link>
        <h1 className={styles.title}>Admin log in</h1>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="page-password" className={styles.label}>Password</label>
            <input id="page-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoFocus
              autoComplete="current-password"
              className="field w-full px-3 py-2.5"
            />
          </div>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="submit" disabled={loading} className="btn-primary w-full py-3">
            {loading ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        <Link href="/" className={styles.back}>Back to the pool</Link>
      </div>
      <p className={styles.credit}>Photo: <a href="https://commons.wikimedia.org/wiki/File:Kohl_Center,_Madison,_WI_1-5-2012_262_(6791215446).jpg">Richard Hurd</a>, <a href="https://creativecommons.org/licenses/by/2.0/">CC BY 2.0</a>, cropped and darkened</p>
    </div>
  )
}
