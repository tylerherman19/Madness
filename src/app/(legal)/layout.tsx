import PoolThemeScope from '@/app/components/PoolThemeScope'

// Same for every visitor: built ahead like the log in page (see PoolThemeScope).
export const revalidate = 60

export default function Layout({ children }: { children: React.ReactNode }) { return <PoolThemeScope prerender>{children}</PoolThemeScope> }
