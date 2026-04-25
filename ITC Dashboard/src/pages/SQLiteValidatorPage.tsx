import { useEffect, useMemo, useState, type ReactNode } from 'react'
import JSZip from 'jszip'
import { Accordion } from '../components/Accordion'
import { FileUpload } from '../components/FileUpload'
import { ProgressBar } from '../components/ProgressBar'
import { SkeletonCard } from '../components/Skeleton'
import { StatusBadge } from '../components/StatusBadge'
import { submitSqliteValidation } from '../services/api'
import axios, { type AxiosProgressEvent } from 'axios'
import type { SQLiteValidationResult, ValidationStatus, SQLiteFileResult, SQLiteRuleResult, RuleStatus } from '../types'
import { downloadJson } from '../utils/download'
import { formatBytes, formatDateTime } from '../utils/format'

interface SQLiteValidatorPageProps {
  onValidationComplete: () => void
}

export function SQLiteValidatorPage({ onValidationComplete }: SQLiteValidatorPageProps) {
  const [file, setFile] = useState<File | null>(null)
  const [previewItems, setPreviewItems] = useState<string[]>([])
  const [status, setStatus] = useState<ValidationStatus>('pending')
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<SQLiteValidationResult | null>(null)
  const [uploadedStoredFilename, setUploadedStoredFilename] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [validating, setValidating] = useState(false)
  const [rawValidationResponse, setRawValidationResponse] = useState<unknown | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const selectedFile = file

    if (!selectedFile) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPreviewItems([])
      return
    }

    let active = true

    async function readZip() {
      const zipSource = selectedFile as File

      if (!zipSource.name.toLowerCase().endsWith('.zip')) {
        setPreviewItems([])
        return
      }

      try {
        const zip = await JSZip.loadAsync(zipSource)
        const names = Object.values(zip.files)
          .filter((entry) => !entry.dir && entry.name.toLowerCase().endsWith('.sqlite'))
          .map((entry) => entry.name)

        if (active) {
          setPreviewItems(names.length > 0 ? names : ['No .sqlite files found in archive'])
        }
      } catch {
        if (active) {
          setPreviewItems(['Unable to inspect ZIP contents'])
        }
      }
    }

    void readZip()

    return () => {
      active = false
    }
  }, [file])

  const fileResults = useMemo(() => result?.files ?? [], [result])

  const tableGroups = useMemo(() => {
    if (!result) return []

    // Prefer rawValidationResponse (the API-like shape) to group by table names
    const raw = rawValidationResponse as unknown as any
    if (Array.isArray(raw) && raw.length > 0 && Array.isArray(raw[0].files)) {
      const groups = new Map<string, { id: string; title: string; subtitle: string; statusTone: 'failed' | 'completed'; entries: Array<{ column: string; type: string; error: string; file?: string }> }>()

      raw[0].files.forEach((f: any) => {
        const fileName = f.file ?? f.fileName ?? 'unknown'
        const fileStatus = (f.status ?? 'PASSED') === 'FAILED' ? 'failed' : 'completed'
        const failedDetails = Array.isArray(f.failedDetails) ? f.failedDetails : []

        if (failedDetails.length === 0) {
          // If there are no failedDetails, create an entry for the whole file under a synthetic table name
          const key = `${fileName}::(all)`
          groups.set(key, {
            id: key,
            title: `(all) in ${fileName}`,
            subtitle: `${f.totalRules ?? 0} rules`,
            statusTone: fileStatus as 'failed' | 'completed',
            entries: [],
          })
        } else {
          failedDetails.forEach((d: any, idx: number) => {
            const table = d.table ?? '(unknown)'
            const key = `${fileName}::${table}`
            const existing = groups.get(key)
            if (!existing) {
              groups.set(key, {
                id: key,
                title: table,
                subtitle: `From ${fileName}`,
                statusTone: fileStatus as 'failed' | 'completed',
                entries: [{ column: d.column ?? '', type: d.type ?? '', error: d.error ?? '', file: fileName }],
              })
            } else {
              existing.entries.push({ column: d.column ?? '', type: d.type ?? '', error: d.error ?? '', file: fileName })
            }
          })
        }
      })

      return Array.from(groups.values()).map((g) => ({
        id: g.id,
        title: g.title,
        subtitle: g.subtitle,
        status: <StatusBadge tone={g.statusTone}>{g.statusTone === 'failed' ? 'failed' : 'completed'}</StatusBadge>,
        content: (
          <div className="space-y-3">
            {g.entries.length > 0 ? (
              g.entries.map((e, i) => (
                <div key={`${g.id}-${i}`} className="rounded-2xl border border-ink/10 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-ink">{e.type} — {e.column || 'column N/A'}</p>
                    <StatusBadge tone={g.statusTone === 'failed' ? 'failed' : 'completed'}>{g.statusTone === 'failed' ? 'failed' : 'passed'}</StatusBadge>
                  </div>
                  <p className="mt-2 text-sm text-steel">{e.error}</p>
                </div>
              ))
            ) : (
              <div className="rounded-2xl border border-ink/10 bg-white p-4 text-sm text-steel">No failing details for this table.</div>
            )}
          </div>
        ),
      }))
    }

    // Fallback: group by file (original behavior) but render per-file as a single group
    return fileResults.map((fileResult) => ({
      id: fileResult.id,
      title: fileResult.fileName,
      subtitle: `${fileResult.ruleCount} validation rules applied`,
      status: <StatusBadge tone={fileResult.status === 'failed' ? 'failed' : 'completed'}>{fileResult.status}</StatusBadge>,
      content: (
        <div className="space-y-3">
          {fileResult.rules.map((rule) => (
            <div key={rule.id} className="rounded-2xl border border-ink/10 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold text-ink">{rule.name}</p>
                <StatusBadge tone={rule.status}>{rule.status}</StatusBadge>
              </div>
              <p className="mt-2 text-sm text-steel">{rule.details}</p>
            </div>
          ))}
        </div>
      ),
    }))
  }, [result, rawValidationResponse, fileResults])

  async function handleSubmit() {
    if (!file) {
      setError('Select a ZIP file first.')
      return
    }

    const zipFileName = uploadedStoredFilename ?? null
    if (!zipFileName) {
      setError('No uploaded file recorded — please upload using the Upload button first.')
      setStatus('failed')
      return
    }
    setValidating(true)
    setError(null)
    setStatus('running')
    setProgress(5)

    try {
      const webhookUrl = 'http://localhost:5678/webhook/precheck'
      const payload = {
        output: 'validation.json',
        zipFile: zipFileName,
        rules: 'rules.json',
      }

      const resp = await axios.post(webhookUrl, payload, {
        headers: { 'Content-Type': 'application/json' },
      })

      const data = resp?.data

      // store raw response for exact download
      setRawValidationResponse(data)

      // normalize webhook response into SQLiteValidationResult for UI
      const normalized = webhookResponseToSqliteResult(data, file)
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
  }

  function webhookResponseToSqliteResult(raw: unknown, originalFile: File): SQLiteValidationResult {
    // Expect raw to be an array like the user's example
    try {
      const arr = Array.isArray(raw) ? raw : (raw && (raw as any).results ? (raw as any).results : null)
      const entry = Array.isArray(arr) && arr.length > 0 ? arr[0] : null

      const files: SQLiteFileResult[] = Array.isArray(entry?.files)
        ? (entry.files as any[]).map((f, idx) => {
            const totalRules = f.totalRules ?? f.ruleCount ?? 0
            const failedDetails = Array.isArray(f.failedDetails) ? f.failedDetails : []

            // build rule list: failed rules from failedDetails, add placeholders for passed rules
            const failedRules: SQLiteRuleResult[] = failedDetails.map((d: any, i: number) => ({
              id: `${idx}-fail-${i}`,
              name: d.type ?? `rule-${i}`,
              status: ('fail' as RuleStatus),
              details: d.error ?? '',
            }))

            const passedCount = Math.max(0, (f.passedRules ?? (totalRules - failedRules.length)))
            const passedRules: SQLiteRuleResult[] = Array.from({ length: passedCount }).map((_, i) => ({
              id: `${idx}-pass-${i}`,
              name: `passed-${i + 1}`,
              status: ('pass' as RuleStatus),
              details: 'Passed',
            }))

            const rules: SQLiteRuleResult[] = [...passedRules, ...failedRules]

            return {
              id: `${f.file ?? f.fileName}-${idx}`,
              fileName: f.file ?? f.fileName ?? `file-${idx}.sqlite`,
              status: ((f.status ?? 'PASSED') === 'FAILED' ? 'failed' : 'completed') as ValidationStatus,
              ruleCount: totalRules,
              rules,
            }
          })
        : []

      const result: SQLiteValidationResult = {
        runId: `WEBHOOK-${Date.now()}`,
        fileName: entry?.zip ?? originalFile.name,
        fileSize: originalFile.size,
        status: entry?.overallStatus === 'FAILED' ? 'failed' : 'completed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        uploadProgress: 100,
        files,
      }

      return result
    } catch (e) {
      // fallback to empty normalized result
      return {
        runId: `WEBHOOK-${Date.now()}`,
        fileName: originalFile.name,
        fileSize: originalFile.size,
        status: 'failed',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        uploadProgress: 100,
        files: [],
      }
    }
  }

  // Upload handler passed to FileUpload. Parent handles progress/result state.
  async function handleUpload(selected: File) {
    setUploading(true)
    setError(null)
    // keep progress bar static during upload as requested
    // setStatus remains as-is until validation completes
    try {
      const uploadUrl = 'http://localhost:5000/upload'
      const formData = new FormData()
      formData.append('file', selected)
      formData.append('previewNames', JSON.stringify(previewItems))
      const resp = await axios.post(uploadUrl, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const data = resp?.data
      // Do not treat upload response as validation result.
      // Extract stored filename from upload response if present so we can trigger validation later.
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
          // fallback to local filename if backend doesn't provide stored identifier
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

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
        <div className="space-y-6">
          <FileUpload
            title="Upload SQLite ZIP bundle"
            description="Drop a .zip file containing one or more .sqlite files. The preview reads the archive in the browser before submission."
            accept=".zip,application/zip"
            selectedFile={file}
            previewItems={previewItems}
            busy={uploading}
            onFileSelected={(selectedFile) => {
              setFile(selectedFile)
              setResult(null)
              setError(null)
              setStatus('pending')
              setProgress(0)
              setUploadedStoredFilename(null)
              setRawValidationResponse(null)
            }}
            onClear={() => {
              setFile(null)
              setPreviewItems([])
              setResult(null)
              setError(null)
              setStatus('pending')
              setProgress(0)
              setUploadedStoredFilename(null)
              setRawValidationResponse(null)
            }}
            onUpload={handleUpload}
          />

          <div className="grid gap-4 md:grid-cols-3">
            <MetricCard label="Validation status" value={<StatusBadge tone={status}>{status}</StatusBadge>} />
            <MetricCard
              label="Selected file"
              value={file ? file.name : 'No file selected'}
              detail={file ? formatBytes(file.size) : 'Awaiting input'}
            />
            <MetricCard label="Archive preview" value={`${previewItems.length} files`} detail="Frontend-only ZIP inspection" />
          </div>

          <div className="rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-display text-xl font-semibold text-ink">Run SQLite validation</p>
                <p className="mt-1 text-sm text-steel">The workflow validates each SQLite file against the configured rules.</p>
              </div>
              <button
                type="button"
                className="rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy/90 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={handleSubmit}
                disabled={validating || !uploadedStoredFilename || !file}
              >
                {validating ? 'Validating…' : 'Start validation'}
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
              <MetricRow label="SQLite files discovered" value={fileResults.length || '—'} />
              <MetricRow label="Completed at" value={result?.completedAt ? formatDateTime(result.completedAt) : 'Waiting for run'} />
              <MetricRow label="Run status" value={result ? result.status : 'Pending'} />
            </div>
          </div>

          <div className="rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
            <p className="font-display text-lg font-semibold text-ink">Archive contents</p>
            <p className="mt-1 text-sm text-steel">These file names were extracted locally before upload.</p>
            <div className="mt-4 space-y-3">
              {previewItems.length > 0 ? (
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

          <div className="flex gap-3">
            {uploadedStoredFilename && (
              <div className="rounded-full border border-ink/10 bg-white px-4 py-2 text-sm font-semibold text-ink">Uploaded: {uploadedStoredFilename}</div>
            )}

            {rawValidationResponse != null && (
              <button
                type="button"
                className="rounded-full border border-ink/10 bg-white px-4 py-2 text-sm font-semibold text-ink transition hover:bg-mist"
                onClick={() => downloadJson(`${uploadedStoredFilename ?? 'validation'}.json`, rawValidationResponse)}
              >
                Download JSON report
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-4 rounded-[24px] border border-white/70 bg-white/90 p-5 shadow-card">
        <div>
          <p className="font-display text-xl font-semibold text-ink">Per-file rules</p>
          <p className="mt-1 text-sm text-steel">Each SQLite file expands into the rules that passed, warned, or failed.</p>
        </div>

        {result ? (
          <Accordion
            items={tableGroups}
          />
        ) : validating || uploading ? (
          <div className="space-y-3">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : (
          <div className="rounded-[20px] border border-dashed border-ink/15 bg-mist/60 px-5 py-16 text-center text-steel">
            Upload a ZIP archive to see file-level validation output.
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

function transformToRawFormat(validation: SQLiteValidationResult) {
  const files = validation.files ?? []
  const totalFiles = files.length
  const failedCount = files.filter((f) => f.status === 'failed').length
  const passedCount = totalFiles - failedCount

  const out = {
    zip: validation.fileName,
    overallStatus: failedCount > 0 ? 'FAILED' : 'PASSED',
    summary: {
      totalFiles,
      passed: passedCount,
      failed: failedCount,
      skipped: 0,
    },
    files: files.map((f) => {
      const totalRules = f.ruleCount ?? (f.rules ? f.rules.length : 0)
      const passedRules = f.rules ? f.rules.filter((r) => r.status === 'pass').length : 0
      const failedRules = f.rules ? f.rules.filter((r) => r.status === 'fail').length : 0
      const failedDetails = (f.rules ?? [])
        .filter((r) => r.status === 'fail')
        .map((r) => ({ type: r.name ?? 'rule', table: '', column: '', error: r.details ?? '' }))

      return {
        file: f.fileName,
        status: f.status === 'failed' ? 'FAILED' : 'PASSED',
        totalRules,
        passedRules,
        failedRules,
        failedDetails,
      }
    }),
  }

  return [out]
}
