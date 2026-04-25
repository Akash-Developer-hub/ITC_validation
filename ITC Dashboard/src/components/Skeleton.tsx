export function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-[18px] border border-white/60 bg-white/85 p-5 shadow-card">
      <div className="mb-4 h-3 w-24 rounded-full bg-ink/10" />
      <div className="space-y-3">
        <div className="h-4 rounded-full bg-ink/10" />
        <div className="h-4 w-5/6 rounded-full bg-ink/10" />
        <div className="h-4 w-2/3 rounded-full bg-ink/10" />
      </div>
    </div>
  )
}

export function SkeletonTableRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="animate-pulse rounded-2xl border border-white/60 bg-white/85 p-4 shadow-card">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="h-3 rounded-full bg-ink/10" />
            <div className="h-3 rounded-full bg-ink/10" />
            <div className="h-3 rounded-full bg-ink/10" />
            <div className="h-3 rounded-full bg-ink/10" />
          </div>
        </div>
      ))}
    </div>
  )
}
