import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

// The home page is the only page meant for search. Every other page is noindex.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${siteUrl}/`, changeFrequency: 'daily' }]
}
