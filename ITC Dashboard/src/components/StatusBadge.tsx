import type { ReactNode } from 'react'
import type { LogLevel, RuleStatus, Severity, ValidationStatus } from '../types'

type BadgeTone = ValidationStatus | RuleStatus | LogLevel | Severity | 'neutral'

interface StatusBadgeProps {
  tone: BadgeTone
  children?: ReactNode
}

const toneStyles: Record<BadgeTone, string> = {
  pending: 'bg-steel/15 text-steel ring-steel/20',
  running: 'bg-warning/15 text-warning ring-warning/20',
  completed: 'bg-success/15 text-success ring-success/20',
  failed: 'bg-danger/15 text-danger ring-danger/20',
  pass: 'bg-success/15 text-success ring-success/20',
  fail: 'bg-danger/15 text-danger ring-danger/20',
  warning: 'bg-warning/15 text-warning ring-warning/20',
  info: 'bg-navy/10 text-navy ring-navy/15',
  success: 'bg-success/15 text-success ring-success/20',
  error: 'bg-danger/15 text-danger ring-danger/20',
  neutral: 'bg-ink/5 text-ink ring-ink/10',
}

const labels: Record<BadgeTone, string> = {
  pending: 'Pending',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  pass: 'Pass',
  fail: 'Fail',
  warning: 'Warning',
  info: 'Info',
  success: 'Success',
  error: 'Error',
  neutral: 'Neutral',
}

export function StatusBadge({ tone, children }: StatusBadgeProps) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ring-1 ${toneStyles[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotColor(tone)}`} />
      {children ?? labels[tone]}
    </span>
  )
}

function dotColor(tone: BadgeTone): string {
  switch (tone) {
    case 'running':
    case 'warning':
      return 'bg-warning'
    case 'completed':
    case 'pass':
    case 'success':
      return 'bg-success'
    case 'failed':
    case 'fail':
    case 'error':
      return 'bg-danger'
    case 'pending':
      return 'bg-steel'
    case 'info':
      return 'bg-navy'
    default:
      return 'bg-ink/50'
  }
}
