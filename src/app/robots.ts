import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'
import { demoMode } from '@/lib/demo/mode'

// Crawlers that collect text to train AI models. The first is the shared "no AI
// training" signal the large AI companies agreed on in October 2026. Search and
// assistant crawlers (OAI-SearchBot, Claude-SearchBot and so on) are not listed,
// so they follow the general rule and may read the site.
const AI_TRAINING = [
  '__usage_ai-training',
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'Applebot-Extended',
  'meta-externalagent',
  'Amazonbot',
  'MistralAI-Training',
  'CCBot',
  'Bytespider',
]

// Pages that should stay out of search say so themselves (noindex). They are not
// blocked here, because a crawler that cannot open a page never sees that note.
export default function robots(): MetadataRoute.Robots {
  const rules = [
    { userAgent: '*', disallow: '/api/' },
    { userAgent: AI_TRAINING, disallow: '/' },
  ]
  return demoMode() ? { rules } : { rules, sitemap: `${siteUrl}/sitemap.xml` }
}
