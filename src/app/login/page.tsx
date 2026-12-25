import Link from 'next/link'
import AuthShell from '@/app/components/AuthShell'
import { haveSignupsClosedCached } from '@/lib/season'
import LoginForm from './LoginForm'

export default async function LoginPage() {
  const closed = await haveSignupsClosedCached()
  return (
    <AuthShell
      title="Log in"
      links={[
        <Link key="forgot" href="/forgot-pin">Forgot your password?</Link>,
        !closed && <span key="join">New to the pool? <Link href="/signup">Join the pool</Link></span>,
      ]}
    >
      <LoginForm />
    </AuthShell>
  )
}
