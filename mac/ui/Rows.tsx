import type { ReactNode } from 'react'
import { once } from './focus'
import { Icon, type IconName } from './Icon'

export const Tile = ({ icon }: { icon: IconName }) => <span className="ti" aria-hidden><Icon name={icon} /></span>

/** The words of a line: a name, and one line about it that may be cut short. */
export const Words = ({ title, line, children }: { title: ReactNode; line?: ReactNode; children?: ReactNode }) => (
  <span className="tx">
    <b>{title}</b>
    {line && <small>{line}</small>}
    {children}
  </span>
)

interface RowProps {
  /** At the start of the line: an icon, or something in its place. */
  icon?: IconName
  lead?: ReactNode
  /** When it happened, before everything else. */
  time?: string
  title: ReactNode
  line?: ReactNode
  /** At the end of the line: a size, a mark, a button. */
  right?: ReactNode
  /** How much of the biggest line of the list this one is, 0 to 1. `rest`: what is left over, in the grey it has in the disk bar. */
  bar?: number
  rest?: boolean
  /** off: nothing to do with it now. picked: goes in this clean. */
  look?: string
  /** The line opens something, and ends in an arrow. */
  onClick?: () => void
  label?: string
  /** To find the line again when one comes back to it. */
  name?: string
  hint?: string
}

/** One line of a list. */
export function Row({ icon, lead, time, title, line, right, bar, rest, look = '', onClick, label, name, hint }: RowProps) {
  const inner = (
    <>
      {time && <span className="time">{time}</span>}
      {icon ? <Tile icon={icon} /> : lead}
      <Words title={title} line={line}>
        {bar !== undefined && <span className="bb" aria-hidden><i style={{ width: `${Math.max(1, bar * 100)}%`, background: rest ? 'var(--other)' : undefined }} /></span>}
      </Words>
      {right}
    </>
  )
  if (!onClick) return <div className={`row ${look}`} title={hint}>{inner}{rest && <i className="gap" aria-hidden />}</div>
  return (
    <button type="button" className={`row ${look}`} title={hint} aria-label={label} data-name={name} onKeyDown={once} onClick={onClick}>
      {inner}
      <Icon name="next" size={14} w={2.2} />
    </button>
  )
}

/** A line that is ticked. `link` ties it to its sandbag, `slice` when it is only a part of what is in there; `open` leads to the things it is made of. */
export function Pick({ icon, title, line, right, checked, toggle, link, slice, open, hint }: { icon?: IconName; title: string; line?: string; right: ReactNode; checked: boolean | 'mixed'; toggle: () => void; link?: string; slice?: boolean; open?: { label: string; name: string; go: () => void }; hint?: string }) {
  return (
    <div className={checked ? 'row pickd' : 'row off'} data-link={link} data-slice={slice || undefined}>
      <button type="button" className="hit" role="checkbox" aria-checked={checked} title={hint} onKeyDown={once} onClick={toggle}>
        <span className="cb"><Icon name="check" size={14} w={3} /></span>
        {icon && <Tile icon={icon} />}
        <Words title={title} line={line} />
      </button>
      {open && <Link name={open.name} label={open.label} act={open.go}>挑选</Link>}
      {right}
    </div>
  )
}

/** Words that lead somewhere. */
export const Link = ({ children, act, label, name }: { children: ReactNode; act: () => void; label?: string; name?: string }) => (
  <button type="button" className="lnk" aria-label={label} data-name={name} onClick={act}>
    {children}
    <Icon name="next" size={13} w={2.4} />
  </button>
)

/** Where a step stands, at the end of its line. */
export const Mark = ({ state }: { state: 'done' | 'now' | 'wait' }) =>
  state === 'done' ? <span className="tick" aria-hidden><Icon name="check" size={18} w={2.6} /></span> : <i className={state === 'now' ? 'spin' : 'dot'} aria-hidden />

/** A size at the end of a line: the figure in ink, the unit beside it in grey. */
export const Amount = ({ value, unit }: { value: string; unit: string }) => (
  <span className="sz">
    {value}
    <u>{unit}</u>
  </span>
)

/** Something that has to be said above the lists, or, `plain`, that is only good to know. */
export function Call({ children, action, icon = 'warn', role = 'status', plain }: { children: ReactNode; action?: ReactNode; icon?: IconName; role?: 'alert' | 'status'; plain?: boolean }) {
  return (
    <div className={plain ? 'call b' : 'call'} role={role}>
      <Icon name={icon} />
      <span>{children}</span>
      {action}
    </div>
  )
}

/** The one line above the main button. */
export const Say = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <p className="say">
    <Icon name={icon} size={18} />
    <span>{children}</span>
  </p>
)

/** A page with one thing to say: nothing there, being read, or something went wrong. */
export function State({ icon, title, line, action, role = 'status' }: { icon?: IconName; title?: string; line: ReactNode; action?: ReactNode; role?: 'alert' | 'status' }) {
  return (
    <div className="none" role={role}>
      {icon ? <Tile icon={icon} /> : <i className="spin" aria-hidden />}
      {title && <b>{title}</b>}
      <p>{line}</p>
      {action}
    </div>
  )
}
