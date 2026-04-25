import type { AppSection } from '../../types'

interface SidebarProps {
  activeSection: AppSection
  onChange: (section: AppSection) => void
}

const sections: Array<{ id: AppSection; label: string; description: string }> = [
  { id: 'osm', label: 'OSM Validator', description: 'Validate OSM and PBF uploads' },
  { id: 'sqlite', label: 'SQLite Validator', description: 'Inspect ZIP bundles and rules' },
  { id: 'history', label: 'Validation History', description: 'Review prior runs and details' },
  { id: 'logs', label: 'Logs / Results Viewer', description: 'Watch live workflow output' },
]

export function Sidebar({ activeSection, onChange }: SidebarProps) {
  return (
    <aside className="hidden w-80 shrink-0 border-r border-ink/10 bg-white/70 px-4 py-5 backdrop-blur xl:flex xl:flex-col">
      <div className="rounded-[24px] bg-gradient-to-br from-navy via-navy to-ink p-5 text-white shadow-card">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/55">ITC Dashboard</p>
        <h1 className="mt-4 font-display text-2xl font-semibold leading-tight">Validation control center</h1>
        <p className="mt-3 text-sm leading-6 text-white/70">
          Upload files, run n8n workflows, and inspect validation results in one place.
        </p>
      </div>

      <nav className="mt-5 space-y-2">
        {sections.map((section) => {
          const active = activeSection === section.id

          return (
            <button
              key={section.id}
              type="button"
              className={`w-full rounded-[20px] border px-4 py-4 text-left transition ${active ? 'border-navy/10 bg-navy text-white shadow-card' : 'border-transparent bg-white text-ink hover:border-ink/10 hover:bg-mist'}`}
              onClick={() => onChange(section.id)}
            >
              <p className="font-semibold">{section.label}</p>
              <p className={`mt-1 text-sm ${active ? 'text-white/70' : 'text-steel'}`}>{section.description}</p>
            </button>
          )
        })}
      </nav>

      <div className="mt-auto rounded-[22px] border border-ink/10 bg-mist p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-steel">Workflow status</p>
        <div className="mt-3 space-y-2 text-sm text-ink">
          <div className="flex items-center justify-between">
            <span>Frontend</span>
            <span className="font-semibold text-success">Ready</span>
          </div>
          <div className="flex items-center justify-between">
            <span>API layer</span>
            <span className="font-semibold text-warning">Mock fallback enabled</span>
          </div>
        </div>
      </div>
    </aside>
  )
}
