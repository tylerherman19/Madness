import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'
import { demoMode } from '@/lib/demo/mode'

export default function robots(): MetadataRoute.Robots {
  // Crawlers would spend the free server time the demo shares with the real site.
  if (demoMode()) return { rules: { userAgent: '*', disallow: '/' } }
  return { rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/api', '/pick', '/history', '/unsubscribe', '/login', '/signup', '/forgot-pin', '/reset-password'] }, sitemap: `${siteUrl}/sitemap.xml` }
}
