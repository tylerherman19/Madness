import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

// Every public page. Account and admin pages are noindex and stay out.
export default function sitemap(): MetadataRoute.Sitemap {
  const daily = ['/', '/schedule', '/sweat', '/grid'].map(path => ({ url: `${siteUrl}${path}`, changeFrequency: 'daily' as const }))
  const yearly = ['/privacy', '/terms'].map(path => ({ url: `${siteUrl}${path}`, changeFrequency: 'yearly' as const }))
  return [...daily, ...yearly]
}
