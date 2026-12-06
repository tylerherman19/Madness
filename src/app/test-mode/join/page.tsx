import type { Metadata } from 'next'
import JoinSandbox from './JoinSandbox'

export const metadata: Metadata = {
  title: 'Join Testing Mode',
  robots: { index: false, follow: false },
}

export default function JoinTestingModePage() {
  return (
    <main id="main" className="mx-auto max-w-md px-5 py-12">
      <h1 className="text-2xl font-bold">Join Testing Mode</h1>
      <p className="my-4">This invite opens the practice pool in this browser.</p>
      <JoinSandbox />
    </main>
  )
}
