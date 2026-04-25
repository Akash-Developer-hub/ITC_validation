import { isLiveApiMode } from '../../services/api'
import { StatusBadge } from '../StatusBadge'

interface NavbarProps {
  title: string
  subtitle: string
}

export function Navbar({ title, subtitle }: NavbarProps) {
  const live = isLiveApiMode()

  return (
    <header className="sticky top-0 z-20 border-b border-ink/10 bg-mist/80 backdrop-blur-xl">
      <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8 xl:px-10">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-steel">{subtitle}</p>
          <h2 className="mt-1 font-display text-2xl font-semibold text-ink">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge tone={live ? 'success' : 'info'}>{live ? 'Live API' : 'Mock mode'}</StatusBadge>
          <StatusBadge tone="running">Validations ready</StatusBadge>
        </div>
      </div>
    </header>
  )
}
