import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { still } from './glass'
import appIcon from './icon.png'

/** The sheets that are up, the top one last, and what had the keyboard before the first of them. */
const stack: HTMLElement[] = []
let origin: HTMLElement | null = null

/** Only the top sheet takes clicks and keys: one underneath may hold a button that deletes. */
const rank = () => stack.forEach((panel, i) => (panel.parentElement!.inert = i < stack.length - 1))

interface Props {
  title: string
  /** What the question is about, under the title. */
  note?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  /** Escape closes the sheet when this is given. */
  onClose?: () => void
  /** A click outside closes it too. Not for questions about deleting. */
  backdropCloses?: boolean
  /** Narrow, with everything centred: a short question, or what is going on. */
  alert?: boolean
  /** Something is being done; nothing to press. */
  busy?: boolean
}

/** A picture of a sheet that has just been answered, on its way out. The sheet itself is already gone: nothing waits for this. */
function leave(veil: HTMLElement) {
  if (still() || document.hidden) return
  veil.classList.add('leaving')
  veil.inert = true
  veil.setAttribute('aria-hidden', 'true')
  for (const el of [veil, ...veil.querySelectorAll('[role], [aria-label]')]) for (const name of ['role', 'aria-label', 'aria-modal']) el.removeAttribute(name)
  document.body.append(veil)
  setTimeout(() => veil.remove(), 220)
}

/**
 * A panel over the window. While it is up the rest of the window takes neither clicks nor keys,
 * and the keyboard goes back to where it was afterwards.
 */
export function Sheet({ title, note, children, actions, onClose, backdropCloses, alert, busy }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  // Read while rendering: by the time effects run, autoFocus has already moved the keyboard.
  const [before] = useState(() => document.activeElement as HTMLElement | null)

  // A layout effect: the sheet must be on the stack before the sheet underneath looks at who is on top.
  useLayoutEffect(() => {
    const root = document.getElementById('root')!
    const self = panel.current!
    if (root.contains(before)) origin = before
    stack.push(self)
    rank()
    root.inert = true
    if (!self.contains(document.activeElement)) self.focus()
    return () => {
      const picture = self.parentElement!.cloneNode(true) as HTMLElement
      stack.splice(stack.indexOf(self), 1)
      // One sheet often replaces another in the same update; wait to see whether that happened.
      queueMicrotask(() => {
        rank()
        const top = stack.at(-1)
        if (top) {
          // A sheet underneath gets the keyboard back.
          if (!top.contains(document.activeElement)) top.focus()
          return
        }
        root.inert = false
        leave(picture)
        // The button that opened the sheet may be gone, after a clean for one; then the current page's tab.
        const back = origin?.isConnected ? origin : document.querySelector<HTMLElement>('[aria-current="page"]')
        back?.focus()
        origin = null
      })
    }
  }, [before])

  // The buttons can change while the sheet is up; the keyboard must not fall out of it when the focused one goes.
  useEffect(() => {
    const self = panel.current!
    if (stack.at(-1) === self && !self.contains(document.activeElement)) self.focus()
  })

  useEffect(() => {
    if (!onClose) return
    // Escape closes the top sheet only, not everything that is open.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stack.at(-1) === panel.current && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="veil" onClick={(e) => backdropCloses && e.target === e.currentTarget && onClose?.()}>
      <div ref={panel} className={alert ? 'sheet alert' : 'sheet'} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        {/* The app's own icon says whose question this is, as on any Mac. */}
        {busy ? <i className="spin big" aria-hidden /> : <img src={appIcon} alt="" />}
        {/* A sheet that goes from one thing to the next brings its new words in. */}
        <div className="what" key={busy ? 'busy' : 'ask'}>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
          {children}
          {actions && <div className="acts">{actions}</div>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
