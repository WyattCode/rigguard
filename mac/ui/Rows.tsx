import type { ReactNode } from 'react'
import { once } from './focus'
import { Icon, type IconName } from './Icon'

/** A list with its name above it. */
export function Group({ title, side, big, children }: { title: string; side?: ReactNode; /** The list that gives way first when the window is small. */ big?: boolean; children: ReactNode }) {
  return (
    <section className={big ? 'grp big' : 'grp'}>
      <div className="ghd">
        <h3>{title}</h3>
        {side}
      </div>
      <div className="list">{children}</div>
    </section>
  )
}

interface RowProps {
  /** At the start of the line: a tick box, an icon, a mark. */
  lead?: ReactNode
  title: ReactNode
  line?: ReactNode
  /** At the end of the line: a size, a switch, a button. */
  right?: ReactNode
  /** Opens something: the line ends in a chevron. */
  chev?: boolean
  slim?: boolean
  /** Not there yet, or not the point. */
  faint?: boolean
  /** With `onClick`: the line is a tick box, and this is whether it is ticked. */
  checked?: boolean
  onClick?: () => void
  label?: string
  /** The full text, for a line that may be cut short. */
  hint?: string
  /** To find the line again, for one that opens a page of its own. */
  name?: string
}

/** One line of a list. Text starts on one edge and what is at the end stops on one edge, in every list of a column. */
export function Row({ lead, title, line, right, chev, slim, faint, checked, onClick, label, hint, name }: RowProps) {
  const cls = ['row', slim && 'slim', faint && 'faint'].filter(Boolean).join(' ')
  const inner = (
    <>
      {lead ?? <span />}
      <span className="tx">
        <b>{title}</b>
        {line && <small>{line}</small>}
      </span>
      {right ?? <span />}
      <span className="chev">{chev && <Icon name="chevron" size={12} w={2.2} />}</span>
    </>
  )
  if (!onClick) return <div className={cls} title={hint}>{inner}</div>
  return (
    <button type="button" className={cls} title={hint} aria-label={label} role={checked === undefined ? undefined : 'checkbox'} aria-checked={checked} data-name={name} onKeyDown={once} onClick={onClick}>
      {inner}
    </button>
  )
}

/** A grey square with the icon of what the line is about. */
export const Tile = ({ icon }: { icon: IconName }) => (
  <span className="tile" aria-hidden>
    <Icon name={icon} size={16} w={1.8} />
  </span>
)

/** Where a step stands: finished, under way, not begun, or not finished properly. */
export function Mark({ state }: { state: 'done' | 'now' | 'wait' | 'warn' }) {
  return (
    <span className={`lead ${state}`} aria-hidden>
      {state === 'done' && <Icon name="check" size={16} w={2.4} />}
      {state === 'now' && <i className="spin" />}
      {state === 'warn' && <Icon name="warn" size={16} w={1.8} />}
    </span>
  )
}

/** A size at the end of a line: the figure in ink, the unit beside it in grey. */
export const Amount = ({ value, unit }: { value: string; unit: string }) => (
  <span className="sz">
    {value}
    <u>{unit}</u>
  </span>
)

/** Something that has to be said above the lists. An error stays until it is dealt with. */
export function Call({ children, action, tone, role }: { children: ReactNode; action?: ReactNode; tone?: 'bad' | 'ok'; role?: 'alert' | 'status' }) {
  return (
    <div className={tone ? `call ${tone}` : 'call'} role={role}>
      <Icon name={tone === 'ok' ? 'check' : 'warn'} size={16} w={1.8} />
      <span>{children}</span>
      {action}
    </div>
  )
}

/** A page with one thing to say: nothing there, or something went wrong. */
export function State({ icon, title, line, action, role }: { icon: IconName; title: string; line: ReactNode; action?: ReactNode; role?: 'alert' | 'status' }) {
  return (
    <div className="state" role={role}>
      <span className="tile big" aria-hidden><Icon name={icon} size={22} w={1.8} /></span>
      <h2>{title}</h2>
      <p>{line}</p>
      {action && <div className="acts">{action}</div>}
    </div>
  )
}
