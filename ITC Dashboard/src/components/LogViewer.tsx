import { useEffect, useRef } from 'react'
import type { LogEntry } from '../types'
import { formatDateTimeCompact } from '../utils/format'
import { StatusBadge } from './StatusBadge'

interface LogViewerProps {
  logs: LogEntry[]
  paused: boolean
  onTogglePause: () => void
}

export function LogViewer({ logs, paused, onTogglePause }: LogViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (paused) {
      return
    }

    scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [logs, paused])

  return (
    <div className="rounded-[24px] border border-white/70 bg-ink shadow-card">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4 text-white">
        <div>
          <p className="font-display text-lg font-semibold">Live logs</p>
          <p className="text-sm text-white/60">A terminal-style feed for the current validation workflow.</p>
        </div>
        <button
          type="button"
          className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
          onClick={onTogglePause}
        >
          {paused ? 'Resume feed' : 'Pause feed'}
        </button>
      </div>

      <div className="max-h-[32rem] space-y-3 overflow-auto p-5 font-mono text-sm text-white/85">
        {logs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/5 p-8 text-center text-white/60">Waiting for workflow output...</div>
        ) : (
          logs.map((log) => (
            <div key={log.id} className="flex gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
              <div className="mt-0.5 shrink-0">
                <StatusBadge tone={log.level}>{log.level}</StatusBadge>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/45">
                  <span>{formatDateTimeCompact(log.timestamp)}</span>
                  <span>•</span>
                  <span>{log.source}</span>
                </div>
                <p className="mt-2 text-white/88">{log.message}</p>
              </div>
            </div>
          ))
        )}
        <div ref={scrollRef} />
      </div>
    </div>
  )
}
