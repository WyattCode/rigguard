import { useLayoutEffect, useRef, useState } from 'react'
import { sizeText } from './format'
import type { Arc } from './layout'
import { Size } from './Size'

const TONE: Record<Arc['tone'] | 'track', string> = { other: 'var(--t-other)', lead: 'var(--t-lead)', rest: 'var(--t-rest)', can: 'var(--acc)', track: 'var(--track)' }

/** One entry under the ring: a part of it by name, and how much that is. */
export interface Key {
  tone: Arc['tone'] | 'track'
  name: string
  text: string
}

interface Props {
  /** What a full turn stands for: the whole disk. */
  total: number
  /** Clockwise from the top. What is left of the turn is free space. */
  arcs: Arc[]
  /** The one figure of the page, and what it is. */
  cap: string
  bytes: number
  /** Not known yet. */
  none?: boolean
  note?: string
  keys: Key[]
  /** Something is being read or deleted: a mark runs round the ring so the page never looks frozen. */
  busy?: boolean
}

const TICKS = Array.from({ length: 100 }, (_, i) => {
  const a = (i * 3.6 * Math.PI) / 180
  const far = i % 25 === 0 ? 198 : 194
  return <path key={i} d={`M${(200 + 188 * Math.sin(a)).toFixed(1)} ${(200 - 188 * Math.cos(a)).toFixed(1)}L${(200 + far * Math.sin(a)).toFixed(1)} ${(200 - far * Math.cos(a)).toFixed(1)}`} strokeOpacity={i % 25 === 0 ? 0.45 : 0.16} />
})

/** Every part the ring can have, clockwise. A part that is not there has no length, so that it can grow out of its place. */
const SLOTS = ['other', 'lead', 'rest', 'can', 'off'] as const
/** The ring as last drawn, on whichever page: the next page's ring starts from it and turns into its own. */
let last: { length: number; start: number }[] = SLOTS.map(() => ({ length: 0, start: 0 }))

/** The disk as a ring. Grey is what is used; the one part in colour is what can be cleaned. */
export function Dial({ total, arcs, cap, bytes, none, note, keys, busy }: Props) {
  // What can be cleaned is often a sliver of the disk; it still has to be found.
  const turns = arcs.map((arc) => (arc.bytes > 0 && total > 0 ? Math.max((arc.bytes / total) * 360, arc.tone === 'can' ? 1.2 : 0.4) : 0))
  // On a full disk the slivers would run past the top, over the first part: the biggest part gives way.
  const past = turns.reduce((n, t) => n + t, 0) - 360
  if (past > 0) turns[turns.indexOf(Math.max(...turns))] -= past
  let at = 0
  const parts = SLOTS.map((slot) => {
    const i = arcs.findIndex((arc) => (arc.tone === 'can' && arc.faint ? 'off' : arc.tone) === slot)
    const shown = i < 0 ? 0 : turns[i]
    const gap = shown > 1.4 ? 0.7 : 0
    const start = at + gap / 2
    at += shown
    return { length: Math.max(0, shown - gap), start, faint: i >= 0 && arcs[i].faint }
  })
  // The first drawing is the ring of the page before; the one right after it is this page's own, and the parts move there.
  const svg = useRef<SVGSVGElement>(null)
  const [arrived, setArrived] = useState(false)
  useLayoutEffect(() => {
    svg.current!.getBoundingClientRect()
    setArrived(true)
  }, [])
  useLayoutEffect(() => {
    if (arrived) last = parts
  })
  const drawn = SLOTS.map((slot, i) => {
    const { length, start } = arrived ? parts[i] : last[i]
    const can = slot === 'can' || slot === 'off'
    return (
      <circle key={slot} className={can ? 'arc can' : 'arc'} cx="200" cy="200" r="160" pathLength={360} stroke={TONE[slot === 'off' ? 'can' : slot]} strokeOpacity={parts[i].faint ? 0.35 : 1} strokeDasharray={`${length.toFixed(2)} 360`} strokeDashoffset={(-start).toFixed(2)} />
    )
  })
  return (
    <>
      <div className="dial" role="img" aria-label={none ? cap : `${cap} ${sizeText(bytes)}${note ? `，${note}` : ''}`}>
        <svg ref={svg} viewBox="0 0 400 400" aria-hidden>
          <g stroke="var(--ink)">{TICKS}</g>
          <circle cx="200" cy="200" r="160" fill="none" stroke="var(--track)" strokeWidth="24" />
          <g transform="rotate(-90 200 200)">
            {drawn}
            {busy && <circle className="orbit" cx="200" cy="200" r="191" pathLength={360} strokeDasharray="14 346" />}
          </g>
          {/* Light and shade across its width: the ring is a tube of glass, not a flat band. */}
          <radialGradient id="tube" gradientUnits="userSpaceOnUse" cx="200" cy="200" r="172">
            <stop offset="0.86" stopColor="#000" stopOpacity="0.16" />
            <stop offset="0.9" stopColor="#fff" stopOpacity="0.04" />
            <stop offset="0.955" stopColor="#fff" stopOpacity="0.42" />
            <stop offset="0.985" stopColor="#fff" stopOpacity="0.06" />
            <stop offset="1" stopColor="#000" stopOpacity="0.12" />
          </radialGradient>
          <circle className="tube" cx="200" cy="200" r="160" stroke="url(#tube)" />
          <circle className="shine" cx="200" cy="200" r="171.6" />
        </svg>
        <div className="mid" aria-hidden>
          <span className="cap">{cap}</span>
          <span className="fig">
            {none ? '—' : <Size bytes={bytes} split />}
          </span>
          {note && <span className="cap">{note}</span>}
        </div>
      </div>
      <div className="key">
        {keys.map((k) => (
          <span key={k.name}>
            <i style={{ background: TONE[k.tone] }} />
            <b>{k.name}</b>
            {k.text}
          </span>
        ))}
      </div>
    </>
  )
}
