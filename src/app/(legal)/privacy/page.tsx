import InfoPage from '@/app/components/InfoPage'
import { pageMetadata } from '@/lib/site'

export const metadata = pageMetadata('Privacy Policy', 'The Pick and Pray privacy policy.', '/privacy', false)

// The owner approves this wording. Don't expand it.
export default function PrivacyPage() {
  return <InfoPage title="Privacy policy">
    <p>We use the data you give us: your name, Venmo, phone number and email. We store those to run the pool.</p>
    <p>We do not sell your data.</p>
  </InfoPage>
}
