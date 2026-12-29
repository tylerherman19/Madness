'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Reveal } from '@/app/components/Reveal'
import SiteHeader from '@/app/components/SiteHeader'
import { signupValidationError } from '@/lib/signupValidation'
import { resetViewer, seedViewer } from '@/app/components/useViewer'
import s from '@/app/components/pp.module.css'

// Opens Venmo with the fee filled in. The page always says who to pay and how
// much as well, in case the link can't open the app.
const VENMO = 'https://venmo.com/griffinsell?txn=pay&amount=25&note=' + encodeURIComponent('Pick and Pray entry')

type Field = 'name' | 'email' | 'phone' | 'venmo' | 'password'
// Which field a message belongs to, so it can sit under that field.
function fieldFor(message: string): Field | null {
  if (/^Name/.test(message)) return 'name'
  if (/email/i.test(message)) return 'email'
  if (/phone/i.test(message)) return 'phone'
  if (/venmo/i.test(message)) return 'venmo'
  if (/password/i.test(message)) return 'password'
  return null
}

type FormError = { field: Field | null; text: string; login?: boolean }
const EMPTY: Record<Field, string> = {
  name: 'Enter your full name',
  email: 'Enter your email',
  phone: 'Enter your phone number',
  venmo: 'Enter your Venmo handle',
  password: 'Enter a password',
}

// Eases open under its field. It keeps the last message while it closes, so the words don't vanish first.
function ErrorLine({ id, error }: { id: string; error: FormError | null }) {
  const [last, setLast] = useState(error)
  if (error && error !== last) setLast(error)
  return (
    <Reveal open={!!error}>
      <p id={id} role="alert" className={s.joinError}>{last?.text}{last?.login && <> <Link href="/login">Log in</Link></>}</p>
    </Reveal>
  )
}

// `march2027`: this is the 2027 tournament, whose first day is known.
export default function SignupForm({ march2027 }: { march2027: boolean }) {
  const router = useRouter()
  const [values, setValues] = useState<Record<Field, string>>({ name: '', email: '', phone: '', venmo: '', password: '' })
  const [show, setShow] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  const [loading, setLoading] = useState(false)
  // Set once the entry is saved. `name` is null when the player could not be
  // logged in automatically and has to do it themselves.
  const [done, setDone] = useState<{ name: string | null; picksOpen: boolean } | null>(null)

  function fail(next: FormError) {
    setError(next)
    if (next.field) document.getElementById(`signup-${next.field}`)?.focus()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const body = { full_name: values.name.trim(), email: values.email.trim(), phone: values.phone.trim(), venmo: values.venmo.trim(), password: values.password }
    const empty = (Object.keys(EMPTY) as Field[]).find((id) => !values[id].trim())
    if (empty) { fail({ field: empty, text: EMPTY[empty] }); return }
    const invalid = signupValidationError(body)
    if (invalid) { fail({ field: fieldFor(invalid), text: invalid }); return }
    setLoading(true)
    try {
      const res = await fetch('/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (res.status === 409) { fail({ field: 'email', text: 'This email already has an entry.', login: true }); return }
      if (!res.ok) { setError({ field: null, text: data.error || 'Something went wrong. Try again.' }); return }
      resetViewer()
      setDone({ name: data.logged_in ? data.full_name : null, picksOpen: !!data.picks_open })
      if (data.logged_in) {
        seedViewer({ name: data.full_name, pick: data.picks_open ? 'open' : 'none', signupsClosed: false })
        // Pages kept from before signing up were built for a signed-out visitor.
        router.refresh()
      }
    } catch {
      setError({ field: null, text: 'Something went wrong. Try again.' })
    } finally {
      setLoading(false)
    }
  }

  if (done) {
    // A new tab, so this page is still here if Venmo doesn't open.
    const pay = <a key="pay" className={`${s.cta} ${done.picksOpen ? s.ctaQuiet : ''}`} href={VENMO} target="_blank" rel="noreferrer">Pay with Venmo</a>
    const next = !done.name ? <Link key="next" className={`${s.cta} ${s.ctaQuiet}`} href="/login">Log in</Link>
      : done.picksOpen ? <Link key="next" className={s.cta} href="/pick">Make your pick</Link>
        : <Link key="next" className={`${s.cta} ${s.ctaQuiet}`} href="/">Go to the pool</Link>
    return (
      <>
        <SiteHeader hideAction />
        <main id="main" className={s.main}>
          <h1 className={s.title}>You’re in{done.name ? `, ${done.name.split(' ')[0]}` : ''}</h1>
          <p className={s.subtitle}>{done.picksOpen
            ? `Picks lock at the first tip${march2027 ? ' on Thursday, March 18' : ''}`
            : march2027 ? 'Picks open in March. First games Thursday, March 18' : 'Picks are not open yet'}</p>
          <section className={s.hero} aria-label="Entry fee">
            <p className={s.heroAlive}><b className={s.bigNum}>$25</b> <span className={s.bigSub}>entry</span></p>
            <div className={s.heroMain}><span>
              <b className={s.heroTeam}>Venmo @griffinsell</b>
              <small className={s.heroNote}>Pay to hold your spot{!done.name && ', then log in with your new password'}</small>
            </span></div>
            <div className={s.heroActions}>{done.picksOpen ? [next, pay] : [pay, next]}</div>
          </section>
        </main>
      </>
    )
  }

  const field = (id: Field, label: string, props: React.InputHTMLAttributes<HTMLInputElement>, extra?: React.ReactNode) => (
    <div className={s.joinField}>
      <label htmlFor={`signup-${id}`}>{label}</label>
      <span className={s.joinInput}>
        <input
          id={`signup-${id}`} name={id} required value={values[id]}
          onChange={(e) => setValues({ ...values, [id]: e.target.value })}
          aria-invalid={error?.field === id || undefined} aria-describedby={error?.field === id ? `signup-${id}-error` : undefined}
          className="field w-full px-3 py-2.5" {...props}
        />
        {extra}
      </span>
      <ErrorLine id={`signup-${id}-error`} error={error?.field === id ? error : null} />
    </div>
  )

  return (
    <>
      <SiteHeader hideAction />
      <main id="main" className={s.main}>
        <h1 className={s.title}>Join the pool</h1>
        <div className={s.joinHead}>
          <a href="/#rules" target="_blank">Read the rules</a>
          <p>Already joined? <Link href="/login">Log in</Link></p>
        </div>
        <div className={s.joinSplit}>
          <dl className={s.joinFacts}>
            <div><dt>$25</dt><dd>Venmo @griffinsell</dd></div>
            <div><dt>{march2027 ? 'March 18' : 'First tip'}</dt><dd>Sign-ups close</dd></div>
          </dl>
          <form onSubmit={handleSubmit} noValidate className={`${s.authBody} ${s.joinForm}`} aria-busy={loading}>
            {field('name', 'Full name', { maxLength: 80, autoComplete: 'name' })}
            {field('email', 'Email', { type: 'email', maxLength: 254, autoComplete: 'email' })}
            {field('phone', 'Phone', { type: 'tel', maxLength: 20, autoComplete: 'tel' })}
            {field('venmo', 'Venmo handle', { maxLength: 50, placeholder: '@yourhandle', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false })}
            {field('password', 'Create a password', { type: show ? 'text' : 'password', maxLength: 72, placeholder: 'At least 8 characters', autoComplete: 'new-password' },
              <button type="button" onClick={() => setShow(!show)} aria-pressed={show} aria-label="Show password">{show ? 'Hide' : 'Show'}</button>)}
            <div className={s.joinSubmit}>
              <ErrorLine id="signup-error" error={error && !error.field ? error : null} />
              <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Joining…' : 'Join the pool'}</button>
            </div>
            {/* New tabs, so a half-filled form isn't lost. */}
            <p className={s.joinTerms}>By joining, you agree to the <a href="/terms" target="_blank">terms and conditions</a> and <a href="/privacy" target="_blank">privacy policy</a>.</p>
          </form>
        </div>
      </main>
    </>
  )
}
