import type { Metadata } from 'next'
export const metadata: Metadata = { title: 'Admin', description: 'Pick and Pray pool administration.', robots: { index: false, follow: false } }
import { getAdminSession } from '@/lib/session'
import { getPoolConfig } from '@/lib/pool'
import { themeStyle } from '@/lib/poolTheme'
import { isTestMode } from '@/lib/testMode'
import { demoMode } from '@/lib/demo/mode'
import AdminNav from './AdminNav'

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // The pool gives the season's accent, the same as the pool pages.
  const [isAdmin, testMode, pool] = await Promise.all([getAdminSession(), isTestMode(), getPoolConfig()])

  // Allow /admin/login without auth
  // (Next.js will still render the layout for /admin/login — handle in the page)
  // We check the path to avoid redirect loops

  return (
    <div className="admin-shell min-h-screen" style={themeStyle(pool.competition_mode)}>
      {isAdmin && <AdminNav testMode={testMode} testing={!demoMode()} />}
      <main id="main" className={isAdmin ? 'admin-canvas' : 'admin-login-canvas'}>{children}</main>
    </div>
  )
}
