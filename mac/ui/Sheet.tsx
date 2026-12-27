import { useEffect, type ReactNode } from 'react'

/** A panel over the window. Escape closes it unless there is nothing to close it to. */
export function Sheet({ title, children, actions, onClose }: { title: string; children?: ReactNode; actions?: ReactNode; onClose?: () => void }) {
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="dim">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  )
}

export function Rows({ rows }: { rows: { name: string; detail?: string; value: string; bad?: boolean }[] }) {
  return (
    <div className="rows">
      {rows.map((r, i) => (
        <div key={i}>
          <span>
            <strong>{r.name}</strong>
            {r.detail && <span className="mut">{r.detail}</span>}
          </span>
          <span className={r.bad ? 'bad' : 'mut num'}>{r.value}</span>
        </div>
      ))}
    </div>
  )
}
