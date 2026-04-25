import { useState } from 'react'
import { Navbar } from './components/layout/Navbar'
import { Sidebar } from './components/layout/Sidebar'
import { HistoryPage } from './pages/HistoryPage'
import { LogsPage } from './pages/LogsPage'
import { OsmValidatorPage } from './pages/OsmValidatorPage'
import { SQLiteValidatorPage } from './pages/SQLiteValidatorPage'
import type { AppSection } from './types'

function App() {
  const [activeSection, setActiveSection] = useState<AppSection>('osm')
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0)

  function handleValidationComplete() {
    setHistoryRefreshToken((value) => value + 1)
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-mist text-ink">
      <div className="absolute inset-0 bg-gradient-to-br from-white via-mist to-navy/10" />
      <div className="absolute -left-24 top-24 h-72 w-72 rounded-full bg-navy/10 blur-3xl" />
      <div className="absolute right-0 top-0 h-96 w-96 rounded-full bg-success/10 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen max-w-[1680px]">
        <Sidebar activeSection={activeSection} onChange={setActiveSection} />

        <div className="flex min-h-screen flex-1 flex-col">
          <Navbar title={sectionTitle(activeSection)} subtitle="n8n workflow dashboard" />

          <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8 xl:px-10">
            {activeSection === 'osm' && <OsmValidatorPage onValidationComplete={handleValidationComplete} />}
            {activeSection === 'sqlite' && <SQLiteValidatorPage onValidationComplete={handleValidationComplete} />}
            {activeSection === 'history' && <HistoryPage refreshToken={historyRefreshToken} />}
            {activeSection === 'logs' && <LogsPage />}
          </main>
        </div>
      </div>
    </div>
  )
}

function sectionTitle(section: AppSection): string {
  switch (section) {
    case 'osm':
      return 'OSM Validator'
    case 'sqlite':
      return 'SQLite Validator'
    case 'history':
      return 'Validation History'
    case 'logs':
      return 'Logs / Results Viewer'
    default:
      return 'Validation Dashboard'
  }
}

export default App
