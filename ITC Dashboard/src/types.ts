export type AppSection = 'osm' | 'sqlite' | 'history' | 'logs'

export type ValidationStatus = 'pending' | 'running' | 'completed' | 'failed'
export type Severity = 'error' | 'warning' | 'info'
export type RuleStatus = 'pass' | 'fail' | 'warning'
export type LogLevel = 'info' | 'success' | 'warning' | 'error'

export interface OsmFinding {
  id: string
  tag: string
  severity: Severity
  issue: string
  expectedValue: string
  actualValue: string
  location: string
}

export interface OsmValidationResult {
  runId: string
  fileName: string
  fileSize: number
  status: ValidationStatus
  startedAt: string
  completedAt: string | null
  uploadProgress: number
  summary: {
    missingRequiredTags: number
    invalidTagValues: number
    totalFindings: number
  }
  findings: OsmFinding[]
}

export interface SQLiteRuleResult {
  id: string
  name: string
  status: RuleStatus
  details: string
}

export interface SQLiteFileResult {
  id: string
  fileName: string
  status: ValidationStatus
  ruleCount: number
  rules: SQLiteRuleResult[]
}

export interface SQLiteValidationResult {
  runId: string
  fileName: string
  fileSize: number
  status: ValidationStatus
  startedAt: string
  completedAt: string | null
  uploadProgress: number
  files: SQLiteFileResult[]
}

export interface ValidationHistoryItem {
  runId: string
  fileType: 'OSM' | 'SQLite'
  fileName: string
  timestamp: string
  status: ValidationStatus
  summary: string
}

export interface LogEntry {
  id: string
  timestamp: string
  level: LogLevel
  message: string
  source: string
}

export interface ValidationRunBase {
  history: ValidationHistoryItem
  logs: LogEntry[]
}

export interface OsmValidationRun extends ValidationRunBase {
  kind: 'OSM'
  result: OsmValidationResult
}

export interface SQLiteValidationRun extends ValidationRunBase {
  kind: 'SQLite'
  result: SQLiteValidationResult
}

export type ValidationRun = OsmValidationRun | SQLiteValidationRun
