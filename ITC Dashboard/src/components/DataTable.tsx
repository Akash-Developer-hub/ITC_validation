import { useMemo, useState, type ReactNode } from 'react'

interface DataTableColumn<T> {
  header: string
  accessor: (row: T) => string | number
  cell?: (row: T) => ReactNode
  sortable?: boolean
  className?: string
}

interface DataTableProps<T> {
  rows: T[]
  columns: Array<DataTableColumn<T>>
  rowKey: (row: T) => string
  searchPlaceholder?: string
  searchKeys?: Array<(row: T) => string>
  emptyTitle?: string
  emptyDescription?: string
}

type SortDirection = 'asc' | 'desc'

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  searchPlaceholder = 'Search',
  searchKeys,
  emptyTitle = 'No data available',
  emptyDescription = 'Try a different filter or upload a new file.',
}: DataTableProps<T>) {
  const [query, setQuery] = useState('')
  const [sortIndex, setSortIndex] = useState(0)
  const [direction, setDirection] = useState<SortDirection>('asc')

  const searchable = searchKeys ?? columns.map((column) => column.accessor)

  const sortedRows = useMemo(() => {
    const filtered = rows.filter((row) => {
      if (!query.trim()) {
        return true
      }

      const needle = query.toLowerCase()
      return searchable.some((accessor) => accessor(row).toString().toLowerCase().includes(needle))
    })

    const sorted = filtered.slice()
    const column = columns[sortIndex]

    if (column?.sortable) {
      sorted.sort((left, right) => {
        const leftValue = column.accessor(left)
        const rightValue = column.accessor(right)

        if (leftValue === rightValue) {
          return 0
        }

        const result = leftValue > rightValue ? 1 : -1
        return direction === 'asc' ? result : -result
      })
    }

    return sorted
  }, [columns, direction, query, rows, searchable, sortIndex])

  return (
    <div className="overflow-hidden rounded-[24px] border border-white/70 bg-white/90 shadow-card backdrop-blur-sm">
      <div className="flex flex-col gap-3 border-b border-ink/10 px-5 py-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="font-display text-lg font-semibold text-ink">Validation results</p>
          <p className="text-sm text-steel">Search, sort, and inspect the data returned from the workflow.</p>
        </div>
        <label className="flex min-w-0 flex-1 items-center gap-3 rounded-full border border-ink/10 bg-mist px-4 py-2 md:max-w-sm">
          <span className="text-xs font-semibold uppercase tracking-[0.18em] text-steel">Search</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-steel"
            placeholder={searchPlaceholder}
          />
        </label>
      </div>

      {sortedRows.length === 0 ? (
        <div className="px-5 py-16 text-center">
          <p className="font-display text-xl font-semibold text-ink">{emptyTitle}</p>
          <p className="mt-2 text-sm text-steel">{emptyDescription}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-ink/10 text-left">
            <thead className="bg-mist/60 text-xs uppercase tracking-[0.18em] text-steel">
              <tr>
                {columns.map((column, index) => (
                  <th key={column.header} className="px-5 py-4 font-semibold">
                    <button
                      type="button"
                      className={`inline-flex items-center gap-2 ${column.sortable ? 'transition hover:text-ink' : 'cursor-default'}`}
                      onClick={() => {
                        if (!column.sortable) {
                          return
                        }

                        if (sortIndex === index) {
                          setDirection(direction === 'asc' ? 'desc' : 'asc')
                          return
                        }

                        setSortIndex(index)
                        setDirection('asc')
                      }}
                    >
                      {column.header}
                      {column.sortable && sortIndex === index && <span>{direction === 'asc' ? '↑' : '↓'}</span>}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10 bg-white">
              {sortedRows.map((row) => (
                <tr key={rowKey(row)} className="transition hover:bg-mist/60">
                  {columns.map((column) => (
                    <td key={column.header} className={`px-5 py-4 align-top text-sm text-ink ${column.className ?? ''}`}>
                      {column.cell ? column.cell(row) : column.accessor(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
