interface ProgressBarProps {
  value: number
  label?: string
}

export function ProgressBar({ value, label }: ProgressBarProps) {
  const normalized = Math.max(0, Math.min(100, value))

  return (
    <div className="space-y-2">
      {(label || normalized > 0) && (
        <div className="flex items-center justify-between text-sm text-steel">
          <span>{label ?? 'Progress'}</span>
          <span>{normalized}%</span>
        </div>
      )}
      <div className="h-2 overflow-hidden rounded-full bg-ink/10">
        <div className="h-full rounded-full bg-gradient-to-r from-navy to-success transition-all duration-300" style={{ width: `${normalized}%` }} />
      </div>
    </div>
  )
}
