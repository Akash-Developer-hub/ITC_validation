import { useEffect, useState } from 'react'
import { StatusBadge } from '../components/StatusBadge'
import { SkeletonTableRows } from '../components/Skeleton'
import { fetchValidationHistory, fetchValidationRun, retryValidation } from '../services/api'
import type { ValidationHistoryItem, ValidationRun } from '../types'
import { formatDateTime } from '../utils/format'

interface HistoryPageProps {
  refreshToken: number
}

export function HistoryPage({ refreshToken }: HistoryPageProps) {
  const [runs, setRuns] = useState<ValidationHistoryItem[]>([])
  const [selectedRun, setSelectedRun] = useState<ValidationRun | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)

  useEffect(() => {
    let active = true

    async function loadHistory() {
      setLoading(true)
      const response = await fetchValidationHistory()

      if (active) {
        setRuns(response)
        setLoading(false)
      }
    }

    void loadHistory()

    return () => {
      active = false
    }
  }, [refreshToken])

  async function openRun(runId: string) {
    setDetailLoading(true)
    const response = await fetchValidationRun(runId)
    setSelectedRun(response)
    setDetailLoading(false)
  }

  async function handleRetry(runId: string) {
    setDetailLoading(true)
    const response = await retryValidation(runId)

    if (response) {
      setSelectedRun(response)
      const updatedRuns = await fetchValidationHistory()
      setRuns(updatedRuns)
    }

    setDetailLoading(false)
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
      <div className="space-y-4 rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
        <div>
          <p className="font-display text-xl font-semibold text-ink">Validation history</p>
          <p className="mt-1 text-sm text-steel">Review previous workflow runs and open the detailed result payload.</p>
        </div>

        {loading ? (
          <SkeletonTableRows rows={5} />
        ) : runs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left">
              <thead className="text-xs uppercase tracking-[0.18em] text-steel">
                <tr>
                  <th className="px-4 py-3 font-semibold">Run ID</th>
                  <th className="px-4 py-3 font-semibold">File type</th>
                  <th className="px-4 py-3 font-semibold">Timestamp</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr
                    key={run.runId}
                    className="cursor-pointer border-t border-ink/10 transition hover:bg-mist/70"
                    onClick={() => void openRun(run.runId)}
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-ink">{run.runId}</p>
                      <p className="mt-1 text-sm text-steel">{run.summary}</p>
                    </td>
                    <td className="px-4 py-4 text-sm text-ink">{run.fileType}</td>
                    <td className="px-4 py-4 text-sm text-ink">{formatDateTime(run.timestamp)}</td>
                    <td className="px-4 py-4">
                      <StatusBadge tone={run.status}>{run.status}</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-[20px] border border-dashed border-ink/15 bg-mist/60 px-5 py-16 text-center text-steel">
            No validation runs have been recorded yet.
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
        <div>
          <p className="font-display text-xl font-semibold text-ink">Run detail</p>
          <p className="mt-1 text-sm text-steel">The selected run is expanded here for quick inspection.</p>
        </div>

        {detailLoading ? (
          <SkeletonTableRows rows={3} />
        ) : selectedRun ? (
          <div className="space-y-4">
            <div className="rounded-[20px] border border-ink/10 bg-mist p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-ink">{selectedRun.history.fileName}</p>
                  <p className="mt-1 text-sm text-steel">
                    {selectedRun.history.fileType} · {selectedRun.history.runId}
                  </p>
                </div>
                <StatusBadge tone={selectedRun.history.status}>{selectedRun.history.status}</StatusBadge>
              </div>
            </div>

            {selectedRun.kind === 'OSM' ? (
              <div className="space-y-3">
                <DetailRow label="Findings" value={selectedRun.result.summary.totalFindings} />
                <DetailRow label="Missing required tags" value={selectedRun.result.summary.missingRequiredTags} />
                <DetailRow label="Invalid tag values" value={selectedRun.result.summary.invalidTagValues} />
                <div className="rounded-[20px] border border-ink/10 bg-white p-4">
                  <p className="text-sm font-semibold text-ink">Sample finding</p>
                  <p className="mt-2 text-sm text-steel">{selectedRun.result.findings[0]?.issue ?? 'No findings available'}</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <DetailRow label="SQLite files" value={selectedRun.result.files.length} />
                <DetailRow
                  label="Failed files"
                  value={selectedRun.result.files.filter((entry) => entry.status === 'failed').length}
                />
                <DetailRow label="Rules applied" value={selectedRun.result.files.reduce((sum, entry) => sum + entry.ruleCount, 0)} />
                <div className="rounded-[20px] border border-ink/10 bg-white p-4">
                  <p className="text-sm font-semibold text-ink">Sample file</p>
                  <p className="mt-2 text-sm text-steel">{selectedRun.result.files[0]?.fileName ?? 'No files available'}</p>
                </div>
              </div>
            )}

            <button
              type="button"
              className="rounded-full border border-ink/10 px-4 py-2 text-sm font-semibold text-ink transition hover:bg-mist disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => void handleRetry(selectedRun.history.runId)}
              disabled={detailLoading}
            >
              Retry run
            </button>
          </div>
        ) : (
          <div className="rounded-[20px] border border-dashed border-ink/15 bg-mist/60 px-5 py-16 text-center text-steel">
            Select a run to inspect the returned workflow output.
          </div>
        )}
      </div>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-white px-4 py-3">
      <span className="text-sm text-steel">{label}</span>
      <span className="text-sm font-semibold text-ink">{value}</span>
    </div>
  )
}
