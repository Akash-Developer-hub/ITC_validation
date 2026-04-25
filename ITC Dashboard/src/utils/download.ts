export function downloadJson(fileName: string, data: unknown): void {
  const payload = JSON.stringify(data, null, 2)
  downloadBlob(fileName, new Blob([payload], { type: 'application/json' }))
}

export function downloadCsv(fileName: string, rows: Array<Record<string, string | number>>): void {
  if (rows.length === 0) {
    downloadBlob(fileName, new Blob([''], { type: 'text/csv' }))
    return
  }

  const headers = Object.keys(rows[0])
  const csv = [
    headers.join(','),
    ...rows.map((row) => headers.map((header) => escapeCsvCell(row[header])).join(',')),
  ].join('\n')

  downloadBlob(fileName, new Blob([csv], { type: 'text/csv' }))
}

function escapeCsvCell(value: string | number): string {
  const text = String(value).replaceAll('"', '""')
  return `"${text}"`
}

function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}
