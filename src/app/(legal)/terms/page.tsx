import Link from 'next/link'
import InfoPage from '@/app/components/InfoPage'
import { pageMetadata } from '@/lib/site'

export const metadata = pageMetadata('Terms and Conditions', 'The Pick and Pray terms and conditions.', '/terms', false)

// The owner approves this wording. It points to the rules instead of copying
// them, so the two can't drift apart.
export default function TermsPage() {
  return <InfoPage title="Terms and conditions">
    <p>By joining the pool, you agree to the <Link href="/#rules">rules</Link>. The rules on this site are always the up-to-date version.</p>
    <p>For anything the rules don’t cover, Griffin Sell, the owner of the pool, has the final say.</p>
  </InfoPage>
}
