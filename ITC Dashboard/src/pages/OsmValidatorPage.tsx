import { useMemo, useState, type ReactNode } from 'react'
import axios, { type AxiosProgressEvent } from 'axios'
import { DataTable } from '../components/DataTable'
import { FileUpload } from '../components/FileUpload'
import { ProgressBar } from '../components/ProgressBar'
import { SkeletonCard, SkeletonTableRows } from '../components/Skeleton'
import { StatusBadge } from '../components/StatusBadge'
import { submitOsmValidation } from '../services/api'
import type { OsmFinding, OsmValidationResult, ValidationStatus } from '../types'
import { downloadCsv, downloadJson } from '../utils/download'
import { formatBytes, formatDateTime } from '../utils/format'

interface OsmValidatorPageProps {
  onValidationComplete: () => void
}

export function OsmValidatorPage({ onValidationComplete }: OsmValidatorPageProps) {
  const [file, setFile] = useState<File | null>(null)
  const [status, setStatus] = useState<ValidationStatus>('pending')
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<OsmValidationResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [uploadedStoredFilename, setUploadedStoredFilename] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [validating, setValidating] = useState(false)
  const [rawValidationResponse, setRawValidationResponse] = useState<unknown | null>(null)
  const [severityFilter, setSeverityFilter] = useState<'all' | OsmFinding['severity']>('all')
  const [tagFilter, setTagFilter] = useState('all')

  const visibleFindings = useMemo(() => {
    if (!result) {
      return []
    }

    const findings = result.findings ?? []

    return findings.filter((finding) => {
      const matchesSeverity = severityFilter === 'all' || finding.severity === severityFilter
      const matchesTag = tagFilter === 'all' || finding.tag === tagFilter
      return matchesSeverity && matchesTag
    })
  }, [result, severityFilter, tagFilter])

  const tagOptions = useMemo(() => {
    if (!result) {
      return []
    }

    const findings = result.findings ?? []
    return Array.from(new Set(findings.map((finding) => finding.tag))).sort()
  }, [result])

  const previewItems = useMemo(() => {
    if (!result) {
      return []
    }

    const findings = result.findings ?? []
    return findings.slice(0, 3).map((finding) => `${finding.tag} · ${finding.severity}`)
  }, [result])

  async function handleSubmit() {
    if (!file) {
      setError('Select an OSM or PBF file first.')
      return
    }
    // If the file was uploaded to the backend, trigger the webhook using the stored name
    if (uploadedStoredFilename) {
      setValidating(true)
      setError(null)
      setStatus('running')
      setProgress(5)
      try {
        const webhookUrl = 'http://192.168.0.5:5678/webhook/osmPrecheck'
        const payload = {
          outPut: 'validation_report.json',
          rules: 'osmRules.json',
          fileName: uploadedStoredFilename ?? file.name,
          ref: uploadedStoredFilename ? `scripts/osmFiles/${uploadedStoredFilename}` : '',
        }

        const resp = await axios.post(webhookUrl, payload, { headers: { 'Content-Type': 'application/json' } })
        const data = resp?.data
        setRawValidationResponse(data)
        const normalized = webhookResponseToOsmResult(data, file)
        setResult(normalized)
        setStatus(normalized.status ?? 'completed')
        setProgress(100)
        onValidationComplete()
      } catch (submissionError) {
        setStatus('failed')
        setError(submissionError instanceof Error ? submissionError.message : 'Unable to trigger validation')
      } finally {
        setValidating(false)
      }
      return
    }

    // Fallback: submit file directly to configured backend
    setLoading(true)
    setError(null)
    setStatus('running')
    setProgress(5)
    try {
      const response = await submitOsmValidation(file, {
        onUploadProgress: (value) => setProgress(value),
      })

      setResult(response)
      setStatus(response.status)
      setProgress(100)
      onValidationComplete()
    } catch (submissionError) {
      setStatus('failed')
      setError(submissionError instanceof Error ? submissionError.message : 'Unable to validate the file.')
    } finally {
      setLoading(false)
    }
  }

  // Upload handler to call the /upload endpoint from the FileUpload component
  async function handleUpload(selected: File) {
    // Keep upload separate from validation like the SQLite flow: upload stores the file and
    // the Start validation button triggers the webhook. Keep progress static during upload.
    setUploading(true)
    setError(null)
    try {
      const uploadUrl = 'http://localhost:5000/upload'
      const formData = new FormData()
      formData.append('file', selected)

      const resp = await axios.post(uploadUrl, formData, { headers: { 'Content-Type': 'multipart/form-data' } })

      const data = resp?.data
      try {
        const results = (data as any)?.results
        if (Array.isArray(results) && results.length > 0) {
          const storedAs = results[0].stored_as || results[0].storedAs || ''
          if (storedAs) {
            const parts = storedAs.split(/\\|\//)
            setUploadedStoredFilename(parts[parts.length - 1])
          }
        } else if (data && typeof data === 'object' && (data as any).stored_as) {
          const storedAs = (data as any).stored_as
          const parts = String(storedAs).split(/\\|\//)
          setUploadedStoredFilename(parts[parts.length - 1])
        } else {
          setUploadedStoredFilename(selected.name)
        }
      } catch {
        setUploadedStoredFilename(selected.name)
      }

      onValidationComplete()
    } catch (err) {
      setStatus('failed')
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  function webhookResponseToOsmResult(raw: unknown, originalFile: File): OsmValidationResult {
    const normalized = raw as any
    const findings = Array.isArray(normalized?.findings)
      ? (normalized.findings as any[]).map((f, i) => ({
          id: f.id ?? `${i}`,
          tag: f.tag ?? 'unknown',
          severity: f.severity ?? 'info',
          issue: f.issue ?? 'No issue provided',
          expectedValue: f.expectedValue ?? 'n/a',
          actualValue: f.actualValue ?? 'n/a',
          location: f.location ?? 'unknown',
        }))
      : []

    const summary = normalized?.summary ?? {
      missingRequiredTags: findings.filter((f) => f.severity === 'error').length,
      invalidTagValues: findings.filter((f) => f.severity === 'warning').length,
      totalFindings: findings.length,
    }

    return {
      runId: normalized?.runId ?? `WEBHOOK-${Date.now()}`,
      fileName: normalized?.fileName ?? originalFile.name,
      fileSize: normalized?.fileSize ?? originalFile.size,
      status: normalized?.status ?? 'completed',
      startedAt: normalized?.startedAt ?? new Date().toISOString(),
      completedAt: normalized?.completedAt ?? new Date().toISOString(),
      uploadProgress: normalized?.uploadProgress ?? 100,
      summary,
      findings,
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
        <div className="space-y-6">
          <FileUpload
            title="Upload OSM / PBF file"
            description="Drop a .osm or .pbf file here, or choose one from disk. The file is sent directly to the validation workflow."
            accept=".osm,.pbf,application/octet-stream"
            selectedFile={file}
            busy={loading}
            onFileSelected={(selectedFile) => {
              setFile(selectedFile)
              setResult(null)
              setError(null)
              setStatus('pending')
              setProgress(0)
            }}
            onUpload={handleUpload}
            onClear={() => {
              setFile(null)
              setResult(null)
              setStatus('pending')
              setProgress(0)
              setError(null)
            }}
          />

          <div className="grid gap-4 md:grid-cols-3">
            <MetricCard label="Validation status" value={<StatusBadge tone={status}>{status}</StatusBadge>} />
            <MetricCard
              label="Selected file"
              value={file ? file.name : 'No file selected'}
              detail={file ? formatBytes(file.size) : 'Awaiting input'}
            />
            <MetricCard label="Upload progress" value={`${progress}%`} detail="Multipart upload and workflow execution" />
          </div>

          <div className="rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-display text-xl font-semibold text-ink">Run validation</p>
                <p className="mt-1 text-sm text-steel">The backend returns missing tags and invalid values as structured findings.</p>
              </div>
              <button
                type="button"
                className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy/90 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={handleSubmit}
                disabled={loading || validating || uploading || (!file && !uploadedStoredFilename)}
              >
                {loading ? 'Validating…' : 'Start validation'}
              </button>
            </div>

            <div className="mt-5">
              <ProgressBar value={progress} label="Workflow progress" />
            </div>

            {error && (
              <div className="mt-5 rounded-2xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger">
                {error}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-[24px] border border-white/70 bg-gradient-to-br from-white to-mist p-5 shadow-card">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-steel">Current summary</p>
            <div className="mt-4 space-y-3">
              <MetricRow label="Missing required tags" value={result?.summary?.missingRequiredTags ?? '—'} />
              <MetricRow label="Invalid tag values" value={result?.summary?.invalidTagValues ?? '—'} />
              <MetricRow label="Total findings" value={result?.summary?.totalFindings ?? '—'} />
              <MetricRow label="Completed at" value={result?.completedAt ? formatDateTime(result.completedAt) : 'Waiting for run'} />
            </div>
          </div>

          <div className="rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
            <p className="font-display text-lg font-semibold text-ink">Preview highlights</p>
            <p className="mt-1 text-sm text-steel">The first findings appear here after validation completes.</p>
            <div className="mt-4 space-y-3">
              {result ? (
                previewItems.map((item) => (
                  <div key={item} className="rounded-2xl bg-mist px-4 py-3 text-sm text-ink">
                    {item}
                  </div>
                ))
              ) : (
                <SkeletonCard />
              )}
            </div>
          </div>

          <div className="rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
            <p className="font-display text-lg font-semibold text-ink">Suggested workflow output</p>
            <p className="mt-1 text-sm text-steel">Uploading a file triggers the n8n workflow, which can map directly into this structure.</p>
          </div>
        </div>
      </div>

      <div className="space-y-4 rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-display text-xl font-semibold text-ink">Findings</p>
            <p className="mt-1 text-sm text-steel">Missing tags and invalid values are searchable, sortable, and filterable.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <select
              value={severityFilter}
              onChange={(event) => setSeverityFilter(event.target.value as 'all' | OsmFinding['severity'])}
              className="rounded-full border border-ink/10 bg-white px-4 py-2 text-sm text-ink outline-none transition focus:border-navy"
            >
              <option value="all">All severities</option>
              <option value="error">Error</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
            <select
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
              className="rounded-full border border-ink/10 bg-white px-4 py-2 text-sm text-ink outline-none transition focus:border-navy"
            >
              <option value="all">All tags</option>
              {tagOptions.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
            {result && (
              <>
                <button
                  type="button"
                  className="rounded-full border border-ink/10 px-4 py-2 text-sm font-semibold text-ink transition hover:bg-mist"
                  onClick={() => downloadJson(`${result.fileName}.json`, result)}
                >
                  Download JSON
                </button>
                <button
                  type="button"
                  className="rounded-full border border-ink/10 px-4 py-2 text-sm font-semibold text-ink transition hover:bg-mist"
                  onClick={() =>
                    downloadCsv(
                      `${result.fileName}.csv`,
                      visibleFindings.map((finding) => ({
                        tag: finding.tag,
                        severity: finding.severity,
                        issue: finding.issue,
                        expectedValue: finding.expectedValue,
                        actualValue: finding.actualValue,
                        location: finding.location,
                      })),
                    )
                  }
                >
                  Download CSV
                </button>
              </>
            )}
          </div>
        </div>

        {result ? (
          <DataTable
            rows={visibleFindings}
            rowKey={(finding) => finding.id}
            searchPlaceholder="Search by tag, issue, or location"
            searchKeys={[(finding) => finding.tag, (finding) => finding.issue, (finding) => finding.location]}
            emptyTitle="No findings matched your filters"
            emptyDescription="Try a different severity or tag filter."
            columns={[
              { header: 'Tag', accessor: (finding) => finding.tag, sortable: true },
              {
                header: 'Severity',
                accessor: (finding) => finding.severity,
                sortable: true,
                cell: (finding) => <StatusBadge tone={finding.severity}>{finding.severity}</StatusBadge>,
              },
              { header: 'Issue', accessor: (finding) => finding.issue, sortable: true },
              { header: 'Expected', accessor: (finding) => finding.expectedValue, sortable: true },
              { header: 'Actual', accessor: (finding) => finding.actualValue, sortable: true },
              { header: 'Location', accessor: (finding) => finding.location, sortable: true },
            ]}
          />
        ) : loading ? (
          <SkeletonTableRows rows={4} />
        ) : (
          <div className="rounded-[20px] border border-dashed border-ink/15 bg-mist/60 px-5 py-16 text-center text-steel">
            Upload a file to populate the table with validation findings.
          </div>
        )}
      </div>
    </div>
  )
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string
  value: ReactNode
  detail?: string
}) {
  return (
    <div className="rounded-[20px] border border-ink/10 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-steel">{label}</p>
      <div className="mt-3 text-lg font-semibold text-ink">{value}</div>
      {detail && <p className="mt-1 text-sm text-steel">{detail}</p>}
    </div>
  )
}

function MetricRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl bg-white px-4 py-3">
      <span className="text-sm text-steel">{label}</span>
      <span className="text-sm font-semibold text-ink">{value}</span>
    </div>
  )
}
