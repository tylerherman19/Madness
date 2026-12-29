'use client'

import SiteHeader from './SiteHeader'
import s from './pp.module.css'

// Log in, password and closed sign-up screens: one narrow column with the form
// first. The surrounding PoolThemeScope sets the season's colors. `links` are
// the screen's secondary routes, all in one style under the form.
export default function AuthShell({
  title,
  description,
  links,
  children,
}: {
  title: string
  description?: React.ReactNode
  links?: React.ReactNode[]
  children: React.ReactNode
}) {
  const shown = (links ?? []).filter(Boolean)
  return (
    <>
      {/* The form is the screen's one action; the header doesn't repeat it. */}
      <SiteHeader hideAction />
      <main id="main" className={`${s.main} ${s.mainNarrow}`}>
        <section className={s.authForm}>
          <h1 className={s.title}>{title}</h1>
          {description && <p className={s.authLede}>{description}</p>}
          <div className={s.authBody}>{children}</div>
          {shown.length > 0 && (
            <ul className={s.authLinks}>
              {shown.map((link, index) => <li key={index}>{link}</li>)}
            </ul>
          )}
        </section>
      </main>
    </>
  )
}
