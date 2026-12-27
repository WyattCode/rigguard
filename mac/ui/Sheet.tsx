import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The sheets that are up, the top one last, and what had the keyboard before the first of them. */
const stack: HTMLElement[] = []
let origin: HTMLElement | null = null

interface Props {
  title: string
  children?: ReactNode
  actions?: ReactNode
  /** Escape closes the sheet when this is given. */
  onClose?: () => void
  /** A click outside closes it too. Not for questions about deleting. */
  backdropCloses?: boolean
}

/**
 * A panel over the window. While it is up the rest of the window takes neither clicks nor keys,
 * and the keyboard goes back to where it was afterwards.
 */
export function Sheet({ title, children, actions, onClose, backdropCloses }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  // Read while rendering: by the time effects run, autoFocus has already moved the keyboard.
  const [before] = useState(() => document.activeElement as HTMLElement | null)

  useEffect(() => {
    const root = document.getElementById('root')!
    const self = panel.current!
    if (root.contains(before)) origin = before
    stack.push(self)
    root.inert = true
    if (!self.contains(document.activeElement)) self.focus()
    return () => {
      stack.splice(stack.indexOf(self), 1)
      // One sheet often replaces another in the same update; wait to see whether that happened.
      queueMicrotask(() => {
        const top = stack.at(-1)
        if (top) {
          // A sheet underneath gets the keyboard back.
          if (!top.contains(document.activeElement)) top.focus()
          return
        }
        root.inert = false
        // The button that opened the sheet may be gone, after a clean for one; then the current page's tab.
        const back = origin?.isConnected ? origin : document.querySelector<HTMLElement>('[aria-current="page"]')
        back?.focus()
        origin = null
      })
    }
  }, [before])

  useEffect(() => {
    if (!onClose) return
    // Escape closes the top sheet only, not everything that is open.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stack.at(-1) === panel.current && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="dim" onClick={(e) => backdropCloses && e.target === e.currentTarget && onClose?.()}>
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <h2>{title}</h2>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>,
    document.body,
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
