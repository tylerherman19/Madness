import { pageMetadata } from '@/lib/site'
import Link from 'next/link'
import AuthShell from '@/app/components/AuthShell'
import { isMarch2027 } from '@/lib/march2027'
import { getPoolConfig } from '@/lib/pool'
import { haveSignupsClosed } from '@/lib/season'
import SignupForm from './SignupForm'

// Re-check every 60s (matches the homepage) so this doesn't freeze at
// whatever haveSignupsClosed() returned at build time — it has to flip to
// closed shortly after the Slate 1 deadline, not stay stuck open for the
// page's lifetime.
export const revalidate = 60

export const metadata = pageMetadata('Join the Pool', 'Create a Pick and Pray account. The entry fee is $25, paid separately through Venmo.', '/signup', false)

export default async function SignupPage() {
  const signupsClosed = await haveSignupsClosed()

  if (signupsClosed) {
    return (
      <AuthShell title="Sign-ups are closed" description="The first games have started.">
        <Link href="/login" className="btn-primary w-full py-3">Log in</Link>
      </AuthShell>
    )
  }

  return <SignupForm march2027={isMarch2027(await getPoolConfig())} />
}
