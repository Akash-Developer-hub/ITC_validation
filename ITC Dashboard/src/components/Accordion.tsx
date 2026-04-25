import { useState, type ReactNode } from 'react'

export interface AccordionItem {
  id: string
  title: string
  subtitle: string
  status?: ReactNode
  content: ReactNode
}

interface AccordionProps {
  items: AccordionItem[]
}

export function Accordion({ items }: AccordionProps) {
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null)

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const open = openId === item.id

        return (
          <div key={item.id} className="overflow-hidden rounded-[22px] border border-white/70 bg-white shadow-card transition hover:shadow-lift">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
              onClick={() => setOpenId(open ? null : item.id)}
            >
              <div>
                <p className="font-display text-base font-semibold text-ink">{item.title}</p>
                <p className="mt-1 text-sm text-steel">{item.subtitle}</p>
              </div>
              <div className="flex items-center gap-3">
                {item.status}
                <span className="text-lg text-steel">{open ? '−' : '+'}</span>
              </div>
            </button>
            <div className={`grid transition-all duration-300 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
              <div className="overflow-hidden border-t border-ink/10 bg-mist/50">
                <div className="px-5 py-4">{item.content}</div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
