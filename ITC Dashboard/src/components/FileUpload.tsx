import { useId, useState, type DragEvent } from 'react'
import { formatBytes } from '../utils/format'

interface FileUploadProps {
  title: string
  description: string
  accept: string
  selectedFile: File | null
  previewItems?: string[]
  busy?: boolean
  onFileSelected: (file: File) => void
  onClear: () => void
  onUpload?: (file: File) => Promise<void>
}

export function FileUpload({
  title,
  description,
  accept,
  selectedFile,
  previewItems = [],
  busy = false,
  onFileSelected,
  onClear,
  onUpload,
}: FileUploadProps) {
  const inputId = useId()
  const [isDragging, setIsDragging] = useState(false)

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setIsDragging(false)

    const file = event.dataTransfer.files[0]
    if (file) {
      onFileSelected(file)
    }
  }

  return (
    <div className="rounded-[24px] border border-white/70 bg-white/85 p-5 shadow-card backdrop-blur-sm transition-shadow hover:shadow-lift">
      <div className="flex items-start justify-between gap-4 border-b border-ink/10 pb-4">
        <div>
          <p className="font-display text-xl font-semibold text-ink">{title}</p>
          <p className="mt-1 text-sm leading-6 text-steel">{description}</p>
        </div>
        <label
          htmlFor={inputId}
          className=" cursor-pointer items-center rounded-full border border-navy/15 bg-navy px-8 py-2 text-sm font-semibold text-white transition hover:bg-navy/90"
        >
          Choose file
        </label>
      </div>

      <div
        className={`mt-5 rounded-[22px] border-2 border-dashed p-5 transition ${isDragging ? 'border-navy bg-navy/5' : 'border-ink/10 bg-mist/70'}`}
        onDragEnter={() => setIsDragging(true)}
        onDragLeave={() => setIsDragging(false)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
        <input
          id={inputId}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) {
              onFileSelected(file)
            }
          }}
        />

        {selectedFile ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-ink">{selectedFile.name}</p>
                <p className="text-sm text-steel">{formatBytes(selectedFile.size)}</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="rounded-full border border-ink/10 px-4 py-2 text-sm font-semibold text-ink transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={onClear}
                  disabled={busy}
                >
                  Clear selection
                </button>
                {onUpload && (
                  <button
                    type="button"
                    className="rounded-full bg-navy px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy/90 disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={async () => {
                      if (!selectedFile) return
                      try {
                        await onUpload(selectedFile)
                      } catch {
                        // parent handles error state
                      }
                    }}
                    disabled={busy}
                  >
                    {busy ? 'Uploading…' : 'Upload'}
                  </button>
                )}
              </div>
            </div>

            {previewItems.length > 0 && (
              <div className="rounded-2xl border border-ink/10 bg-white p-4">
                <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-steel">Preview</p>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {previewItems.map((item) => (
                    <div key={item} className="rounded-xl bg-mist px-3 py-2 text-sm text-ink">
                      {item}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center">
            <p className="font-display text-lg font-semibold text-ink">Drag and drop your file here</p>
            <p className="max-w-md text-sm leading-6 text-steel">{accept}</p>
          </div>
        )}
      </div>
    </div>
  )
}
