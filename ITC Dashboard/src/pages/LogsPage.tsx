import { useEffect, useState } from 'react'
import { LogViewer } from '../components/LogViewer'
import { SkeletonCard } from '../components/Skeleton'
import { fetchLogs } from '../services/api'
import type { LogEntry } from '../types'
import { formatDateTime } from '../utils/format'

export function LogsPage() {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [paused, setPaused] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function loadLogs() {
      if (paused) {
        return
      }

      const response = await fetchLogs()
      if (active) {
        setLogs(response)
        setLoading(false)
      }
    }

    void loadLogs()

    const interval = window.setInterval(() => {
      void loadLogs()
    }, 3000)

    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [paused])

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
      <LogViewer logs={logs} paused={paused} onTogglePause={() => setPaused((value) => !value)} />

      <div className="space-y-4 rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
        <div>
          <p className="font-display text-xl font-semibold text-ink">Feed summary</p>
          <p className="mt-1 text-sm text-steel">The viewer auto-scrolls while live updates are enabled.</p>
        </div>

        {loading ? (
          <SkeletonCard />
        ) : (
          <>
            <SummaryRow label="Entries in buffer" value={logs.length} />
            <SummaryRow label="Latest timestamp" value={logs[0] ? formatDateTime(logs[0].timestamp) : 'No logs yet'} />
            <SummaryRow label="Paused" value={paused ? 'Yes' : 'No'} />
          </>
        )}

        <div className="rounded-[20px] border border-ink/10 bg-mist p-4">
          <p className="text-sm font-semibold text-ink">Usage hint</p>
          <p className="mt-2 text-sm leading-6 text-steel">
            Start a validation run on the upload pages, then come back here to watch the workflow emit events.
          </p>
        </div>
      </div>
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-mist px-4 py-3">
      <span className="text-sm text-steel">{label}</span>
      <span className="text-sm font-semibold text-ink">{value}</span>
    </div>
  )
}
