import axios, { AxiosError } from 'axios'
import type {
  LogEntry,
  OsmFinding,
  OsmValidationResult,
  OsmValidationRun,
  SQLiteFileResult,
  SQLiteRuleResult,
  SQLiteValidationResult,
  SQLiteValidationRun,
  ValidationHistoryItem,
  ValidationRun,
  ValidationStatus,
} from '../types'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL?.trim() || '',
  timeout: 60000,
})

const liveOsmEndpoint = import.meta.env.VITE_OSM_VALIDATION_URL?.trim() || ''
const liveSqliteEndpoint = import.meta.env.VITE_SQLITE_VALIDATION_URL?.trim() || ''
const liveHistoryEndpoint = import.meta.env.VITE_HISTORY_URL?.trim() || ''
const liveLogsEndpoint = import.meta.env.VITE_LOGS_URL?.trim() || ''

const liveMode = Boolean(
  import.meta.env.VITE_API_BASE_URL?.trim() ||
    liveOsmEndpoint ||
    liveSqliteEndpoint ||
    liveHistoryEndpoint ||
    liveLogsEndpoint,
)

type UploadProgressHandler = (value: number) => void

const historyStore: ValidationHistoryItem[] = []
const runStore = new Map<string, ValidationRun>()
const logStore: LogEntry[] = []

seedStores()

export function isLiveApiMode(): boolean {
  return liveMode
}

export async function submitOsmValidation(
  file: File,
  options: { onUploadProgress?: UploadProgressHandler } = {},
): Promise<OsmValidationResult> {
  if (liveMode && liveOsmEndpoint) {
    try {
      const formData = new FormData()
      formData.append('file', file)

      const response = await api.post(liveOsmEndpoint, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (event) => {
          if (event.total) {
            options.onUploadProgress?.(Math.min(98, Math.round((event.loaded / event.total) * 100)))
          }
        },
      })

      const result = normalizeOsmResponse(response.data, file)
      appendOsmRun(result, 'Completed via backend workflow')
      options.onUploadProgress?.(100)
      return result
    } catch (error) {
      if (!isAxiosError(error)) {
        throw error
      }
    }
  }

  return simulateOsmValidation(file, options.onUploadProgress)
}

export async function submitSqliteValidation(
  file: File,
  previewNames: string[],
  options: { onUploadProgress?: UploadProgressHandler } = {},
): Promise<SQLiteValidationResult> {
  if (liveMode && liveSqliteEndpoint) {
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('previewNames', JSON.stringify(previewNames))

      const response = await api.post(liveSqliteEndpoint, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (event) => {
          if (event.total) {
            options.onUploadProgress?.(Math.min(98, Math.round((event.loaded / event.total) * 100)))
          }
        },
      })

      const result = normalizeSqliteResponse(response.data, file, previewNames)
      appendSqliteRun(result, 'Completed via backend workflow')
      options.onUploadProgress?.(100)
      return result
    } catch (error) {
      if (!isAxiosError(error)) {
        throw error
      }
    }
  }

  return simulateSqliteValidation(file, previewNames, options.onUploadProgress)
}

export async function fetchValidationHistory(): Promise<ValidationHistoryItem[]> {
  if (liveMode && liveHistoryEndpoint) {
    try {
      const response = await api.get<ValidationHistoryItem[]>(liveHistoryEndpoint)
      return Array.isArray(response.data) ? response.data : historyStore.slice().reverse()
    } catch {
      return historyStore.slice().reverse()
    }
  }

  return historyStore.slice().reverse()
}

export async function fetchValidationRun(runId: string): Promise<ValidationRun | null> {
  if (liveMode && liveHistoryEndpoint) {
    try {
      const response = await api.get<ValidationRun>(`${liveHistoryEndpoint}/${runId}`)
      return response.data
    } catch {
      return runStore.get(runId) ?? null
    }
  }

  return runStore.get(runId) ?? null
}

export async function fetchLogs(): Promise<LogEntry[]> {
  if (liveMode && liveLogsEndpoint) {
    try {
      const response = await api.get<LogEntry[]>(liveLogsEndpoint)
      return Array.isArray(response.data) ? response.data : logStore.slice()
    } catch {
      return logStore.slice()
    }
  }

  return logStore.slice()
}

export async function retryValidation(runId: string): Promise<ValidationRun | null> {
  const current = runStore.get(runId)
  if (!current) {
    return null
  }

  if (current.kind === 'OSM') {
    const result = buildOsmResult({
      fileName: current.result.fileName,
      fileSize: current.result.fileSize,
      runId: createRunId('OSM'),
      status: 'completed',
    })
    appendOsmRun(result, 'Retried validation')
    return runStore.get(result.runId) ?? null
  }

  const result = buildSqliteResult({
    fileName: current.result.fileName,
    fileSize: current.result.fileSize,
    runId: createRunId('SQL'),
    status: 'completed',
    previewNames: ['retry-1.sqlite', 'retry-2.sqlite'],
  })
  appendSqliteRun(result, 'Retried validation')
  return runStore.get(result.runId) ?? null
}

function seedStores() {
  const initialOsm = buildOsmResult({
    fileName: 'berlin-center.osm',
    fileSize: 6_400_000,
    runId: 'RUN-OSM-1001',
    status: 'completed',
  })
  const initialSqlite = buildSqliteResult({
    fileName: 'province-pack.zip',
    fileSize: 8_200_000,
    runId: 'RUN-SQL-1002',
    status: 'failed',
    previewNames: ['alpha.sqlite', 'beta.sqlite', 'gamma.sqlite'],
  })
  const runningOsm = buildOsmResult({
    fileName: 'sample-update.pbf',
    fileSize: 4_800_000,
    runId: 'RUN-OSM-1003',
    status: 'running',
  })

  appendOsmRun(initialOsm, '12 findings, 5 missing tags', new Date(Date.now() - 1000 * 60 * 24).toISOString())
  appendSqliteRun(initialSqlite, '2 files failed schema rules', new Date(Date.now() - 1000 * 60 * 90).toISOString())
  appendOsmRun(runningOsm, 'Validation in progress', new Date(Date.now() - 1000 * 60 * 12).toISOString())

  logStore.unshift(
    makeLog('info', 'Validation gateway ready', 'System'),
    makeLog('success', 'Loaded 3 historical runs', 'History'),
    makeLog('warning', 'SQLite bundle contains mixed extensions', 'Parser'),
    makeLog('info', 'Awaiting new upload', 'Listener'),
  )
}

function simulateOsmValidation(file: File, onUploadProgress?: UploadProgressHandler): Promise<OsmValidationResult> {
  return new Promise((resolve) => {
    const steps = [15, 32, 51, 69, 84, 97, 100]
    steps.forEach((value, index) => {
      window.setTimeout(() => onUploadProgress?.(value), 120 * (index + 1))
    })

    window.setTimeout(() => {
      const result = buildOsmResult({
        fileName: file.name,
        fileSize: file.size,
        runId: createRunId('OSM'),
        status: 'completed',
      })
      appendOsmRun(result, 'Mock validation completed')
      onUploadProgress?.(100)
      resolve(result)
    }, 900)
  })
}

function simulateSqliteValidation(
  file: File,
  previewNames: string[],
  onUploadProgress?: UploadProgressHandler,
): Promise<SQLiteValidationResult> {
  return new Promise((resolve) => {
    const steps = [12, 28, 44, 63, 79, 95, 100]
    steps.forEach((value, index) => {
      window.setTimeout(() => onUploadProgress?.(value), 120 * (index + 1))
    })

    window.setTimeout(() => {
      const result = buildSqliteResult({
        fileName: file.name,
        fileSize: file.size,
        runId: createRunId('SQL'),
        status: 'completed',
        previewNames,
      })
      appendSqliteRun(result, 'Mock validation completed')
      onUploadProgress?.(100)
      resolve(result)
    }, 1000)
  })
}

function appendOsmRun(result: OsmValidationResult, summary: string, timestamp = new Date().toISOString()): ValidationHistoryItem {
  const historyItem: ValidationHistoryItem = {
    runId: result.runId,
    fileType: 'OSM',
    fileName: result.fileName,
    timestamp,
    status: result.status,
    summary,
  }

  historyStore.unshift(historyItem)

  const run: OsmValidationRun = {
    kind: 'OSM',
    history: historyItem,
    logs: [makeLog('info', 'OSM upload received', 'Gateway'), makeLog('success', 'OSM validation finished', 'Workflow')],
    result,
  }

  runStore.set(result.runId, run)
  logStore.unshift(makeLog('success', `${historyItem.runId} stored in history`, 'History'), makeLog('info', summary, 'Workflow'))
  return historyItem
}

function appendSqliteRun(result: SQLiteValidationResult, summary: string, timestamp = new Date().toISOString()): ValidationHistoryItem {
  const historyItem: ValidationHistoryItem = {
    runId: result.runId,
    fileType: 'SQLite',
    fileName: result.fileName,
    timestamp,
    status: result.status,
    summary,
  }

  historyStore.unshift(historyItem)

  const run: SQLiteValidationRun = {
    kind: 'SQLite',
    history: historyItem,
    logs: [makeLog('info', 'SQLite bundle received', 'Gateway'), makeLog('success', 'SQLite validation finished', 'Workflow')],
    result,
  }

  runStore.set(result.runId, run)
  logStore.unshift(makeLog('success', `${historyItem.runId} stored in history`, 'History'), makeLog('info', summary, 'Workflow'))
  return historyItem
}

function buildOsmResult(input: {
  fileName: string
  fileSize: number
  runId: string
  status: ValidationStatus
}): OsmValidationResult {
  const findings = createOsmFindings(input.fileName, input.fileSize)
  const summary = {
    missingRequiredTags: findings.filter((finding) => finding.severity === 'error').length,
    invalidTagValues: findings.filter((finding) => finding.severity === 'warning').length,
    totalFindings: findings.length,
  }

  return {
    runId: input.runId,
    fileName: input.fileName,
    fileSize: input.fileSize,
    status: input.status,
    startedAt: new Date(Date.now() - 1000 * 24).toISOString(),
    completedAt: input.status === 'completed' ? new Date().toISOString() : null,
    uploadProgress: input.status === 'completed' ? 100 : 0,
    summary,
    findings,
  }
}

function buildSqliteResult(input: {
  fileName: string
  fileSize: number
  runId: string
  status: ValidationStatus
  previewNames: string[]
}): SQLiteValidationResult {
  const files = createSqliteFiles(input.previewNames.length > 0 ? input.previewNames : [input.fileName.replace(/\.zip$/i, '.sqlite')])

  return {
    runId: input.runId,
    fileName: input.fileName,
    fileSize: input.fileSize,
    status: input.status,
    startedAt: new Date(Date.now() - 1000 * 32).toISOString(),
    completedAt: input.status === 'completed' ? new Date().toISOString() : null,
    uploadProgress: input.status === 'completed' ? 100 : 0,
    files,
  }
}

function createOsmFindings(fileName: string, fileSize: number): OsmFinding[] {
  const seed = Array.from(`${fileName}-${fileSize}`).reduce((sum, character) => sum + character.charCodeAt(0), 0)
  const count = 5 + (seed % 4)
  const severities: OsmFinding['severity'][] = ['error', 'warning', 'info']
  const tags = ['highway', 'amenity', 'building', 'surface', 'name', 'access', 'source', 'addr:housenumber']
  const issues = [
    'Missing required value for tag',
    'Value does not match the allowed domain',
    'Tag combination is inconsistent',
    'Geometry metadata is incomplete',
  ]

  return Array.from({ length: count }).map((_, index) => ({
    id: `${seed}-${index}`,
    tag: tags[(seed + index) % tags.length],
    severity: severities[(seed + index) % severities.length],
    issue: issues[(seed + index) % issues.length],
    expectedValue: ['primary', 'yes', 'residential', 'paved', 'official'][(seed + index) % 5],
    actualValue: ['missing', 'null', 'unknown', 'private', ''][(seed + index) % 5],
    location: `${34 + ((seed + index) % 14)}.${(seed + index) % 1000} / ${-118 - ((seed + index) % 9)}.${(seed + index) % 1000}`,
  }))
}

function createSqliteFiles(fileNames: string[]): SQLiteFileResult[] {
  return fileNames.map((fileName, index) => {
    const rules: SQLiteRuleResult[] = [
      {
        id: `${fileName}-1`,
        name: 'Primary key integrity',
        status: index % 3 === 0 ? 'pass' : 'warning',
        details: index % 3 === 0 ? 'Primary key indexes are stable' : 'One index requires compaction',
      },
      {
        id: `${fileName}-2`,
        name: 'Foreign key links',
        status: index % 2 === 0 ? 'pass' : 'fail',
        details: index % 2 === 0 ? 'All references resolve' : '3 orphaned rows detected',
      },
      {
        id: `${fileName}-3`,
        name: 'Bounding box coverage',
        status: 'pass',
        details: 'Coverage aligns with import envelope',
      },
    ]

    return {
      id: `${fileName}-${index}`,
      fileName,
      status: rules.some((rule) => rule.status === 'fail') ? 'failed' : 'completed',
      ruleCount: rules.length,
      rules,
    }
  })
}

function normalizeOsmResponse(data: unknown, file: File): OsmValidationResult {
  const normalized = data as Partial<OsmValidationResult> & { findings?: unknown }
  const findings = Array.isArray(normalized.findings)
    ? normalized.findings.map((finding, index) => {
        const entry = finding as Partial<OsmFinding>
        return {
          id: entry.id ?? `${index}`,
          tag: entry.tag ?? 'unknown',
          severity: entry.severity ?? 'info',
          issue: entry.issue ?? 'No issue provided',
          expectedValue: entry.expectedValue ?? 'n/a',
          actualValue: entry.actualValue ?? 'n/a',
          location: entry.location ?? 'unknown',
        }
      })
    : createOsmFindings(file.name, file.size)

  return {
    runId: normalized.runId ?? createRunId('OSM'),
    fileName: normalized.fileName ?? file.name,
    fileSize: normalized.fileSize ?? file.size,
    status: normalized.status ?? 'completed',
    startedAt: normalized.startedAt ?? new Date().toISOString(),
    completedAt: normalized.completedAt ?? new Date().toISOString(),
    uploadProgress: normalized.uploadProgress ?? 100,
    summary: normalized.summary ?? {
      missingRequiredTags: findings.filter((finding) => finding.severity === 'error').length,
      invalidTagValues: findings.filter((finding) => finding.severity === 'warning').length,
      totalFindings: findings.length,
    },
    findings,
  }
}

function normalizeSqliteResponse(data: unknown, file: File, previewNames: string[]): SQLiteValidationResult {
  const normalized = data as Partial<SQLiteValidationResult> & { files?: unknown }
  const files = Array.isArray(normalized.files)
    ? normalized.files.map((fileEntry, index) => {
        const entry = fileEntry as Partial<SQLiteFileResult> & { rules?: unknown }
        const rules = Array.isArray(entry.rules)
          ? entry.rules.map((ruleEntry, ruleIndex) => {
              const rule = ruleEntry as Partial<SQLiteRuleResult>
              return {
                id: rule.id ?? `${index}-${ruleIndex}`,
                name: rule.name ?? 'Rule',
                status: rule.status ?? 'pass',
                details: rule.details ?? 'No details',
              }
            })
          : createSqliteFiles([entry.fileName ?? `database-${index + 1}.sqlite`])[0].rules

        return {
          id: entry.id ?? `${index}`,
          fileName: entry.fileName ?? previewNames[index] ?? `database-${index + 1}.sqlite`,
          status: entry.status ?? 'completed',
          ruleCount: entry.ruleCount ?? rules.length,
          rules,
        }
      })
    : createSqliteFiles(previewNames)

  return {
    runId: normalized.runId ?? createRunId('SQL'),
    fileName: normalized.fileName ?? file.name,
    fileSize: normalized.fileSize ?? file.size,
    status: normalized.status ?? 'completed',
    startedAt: normalized.startedAt ?? new Date().toISOString(),
    completedAt: normalized.completedAt ?? new Date().toISOString(),
    uploadProgress: normalized.uploadProgress ?? 100,
    files,
  }
}

function createRunId(prefix: 'OSM' | 'SQL'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
}

function makeLog(level: LogEntry['level'], message: string, source: string): LogEntry {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    message,
    source,
  }
}

function isAxiosError(error: unknown): error is AxiosError {
  return axios.isAxiosError(error)
}
