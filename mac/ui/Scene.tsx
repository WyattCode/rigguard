import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { CleanId } from '../shared/types'
import { still } from './glass'
import type { Bag, Flyer, Picture } from './sky'

// A balloon over the hills. A sandbag is one thing that can be cleaned; let it go and the balloon climbs above the clouds.
// The picture repeats what the page beside it says in words, so it is hidden from screen readers.
const DAY = { sky: ['#9fd8dc', '#c6e9e9', '#eaf4e8', '#fde9d2'], far: '#a9d6d4', mid: '#7bbcbb', near: '#4a9d9e', front: '#33858a', cloud: ['#ffffff', '#d9ecec'], thick: 0.94, tree: ['#2f8487', '#226e73'], bag: ['#f9b946', '#db8f1f'], off: ['#ffffff', '#d3e3e2'], rope: '#5c6f6d', cream: '#fff6e6', bask: ['#c58a52', '#94602f'], bird: '#4c7f84', ink: '#0f2226', plate: '#ffffff', halo: ['#fff3d6', 0.95], dusk: 0.28, coats: [['#ff8a6c', '#e95d43'], ['#f6b64c', '#dd9427'], ['#3f9fa6', '#28838b'], ['#f4a58d', '#dc7d62'], ['#74b99a', '#4c9a7a'], ['#f6b64c', '#dd9427']] }
const NIGHT: typeof DAY = { sky: ['#07191f', '#0b2932', '#15444f', '#2c6871'], far: '#1c505b', mid: '#143e48', near: '#0e2e36', front: '#0a242b', cloud: ['#3a747f', '#25545f'], thick: 0.55, tree: ['#17464e', '#0f343b'], bag: ['#ffc566', '#dd9738'], off: ['#55808a', '#42686f'], rope: '#8fb6ba', cream: '#ffedd0', bask: ['#c98d52', '#8f5c30'], bird: '#8db6bb', ink: '#eef6f6', plate: '#fff8ea', halo: ['#cfe9ea', 0.32], dusk: 0.42, coats: [['#ff8b6b', '#d9553c'], ['#f0b354', '#c98529'], ['#4fb3bb', '#2d8a93'], ['#ee9f86', '#c96f57'], ['#7cc4a4', '#4c9a7a'], ['#f0b354', '#c98529']] }
type Colours = typeof DAY

const PUFF = 'M-86 22a22 22 0 0 1 4-43 34 34 0 0 1 58-18 42 42 0 0 1 72 10 27 27 0 0 1 36 25 14 14 0 0 1 0 26Z'
const HULL = 'M0-94C53-94 92-55 92-6 92 42 45 76 19 104H-19C-45 76-92 42-92-6-92-55-53-94 0-94Z'
/** Where each sandbag hangs, below the middle of the balloon. */
const HANG: Record<CleanId, [number, number]> = { devcache: [-68, 194], browser: [66, 190], logs: [-33, 216], trash: [34, 214], leftovers: [0, 236], simulators: [-98, 168] }
/** Where the background programs fly, and how large. */
const FLEET = [[250, 410, 0.6], [92, 442, 0.52], [370, 462, 0.54], [178, 572, 0.56], [314, 600, 0.56], [66, 624, 0.48]]
export const ROOM = FLEET.length
const STARS = [[50, 330, 1.1], [128, 300, 1.5], [404, 116, 1.1], [342, 96, 1.5], [386, 236, 1.1], [30, 410, 1.1], [416, 330, 1.5], [150, 404, 1.1], [350, 300, 1.1], [300, 66, 1.1], [420, 176, 1.1]]
const TREES = [[36, 668, 0.8], [62, 674, 1], [402, 654, 0.9], [376, 660, 0.7], [98, 678, 0.7], [306, 668, 0.5]]
/** The points of the way up: the last one is the latest clean. */
const STOPS = [[72, 664], [160, 622], [244, 596]]
// Wider than the panel: behind the page, and past both sides of it in a wide window.
const HILLS = {
  far: 'M-700 584H-20C50 548 110 552 170 566 230 580 270 534 340 530 400 528 440 548 1300 560H4000V1000H-700Z',
  mid: 'M-700 640H-20C70 596 150 640 240 626 330 600 400 604 1300 640H4000V1000H-700Z',
  near: 'M-700 676H-20C90 646 190 690 280 672 360 654 420 660 1300 690H4000V1000H-700Z',
  front: 'M-700 714H-20C80 690 210 726 320 706 390 694 440 700 1300 724H4000V1000H-700Z',
}

/** One thing in the picture. It travels when its place changes. */
const Part = ({ x = 0, y = 0, k = 1, show = true, cls = '', children, ...more }: { x?: number; y?: number; k?: number; show?: boolean; cls?: string; children: ReactNode; 'data-link'?: string; onClick?: () => void; onAnimationEnd?: () => void }) => (
  <g {...more} className={`part ${cls}`} style={{ transform: `translate(${x}px, ${y}px) scale(${k})`, opacity: show ? 1 : 0 }}>
    {children}
  </g>
)

const Cloud = ({ c, o = 1 }: { c: Colours; o?: number }) => (
  <g opacity={c.thick * o}>
    <path d={PUFF} fill={c.cloud[0]} />
    <path d="M-103 9C-50 17 40 15 95 11 94 18 90 22 84 22H-86C-95 22-101 17-103 9Z" fill={c.cloud[1]} opacity=".7" />
  </g>
)

/** A balloon; with the icon of a program on it when it stands for one. */
function Balloon({ c, coat = c.coats[0], flyer }: { c: Colours; coat?: string[]; flyer?: Flyer }) {
  const night = c === NIGHT
  return (
    <>
      <path d="M-17 116-19 146M17 116 19 146M-6 116-8 146M6 116 8 146" stroke={c.rope} strokeWidth="1.6" />
      {night && <circle cy="124" r="24" fill="url(#lamp)" />}
      <path className="flame" d="M0 111c7 8 6 15 0 19-6-4-7-11 0-19Z" fill="#ffb03a" />
      <path d={HULL} fill={coat[0]} />
      <path d="M0-94C42-72 65-36 65-5 65 42 30 78 12 104H5C14 76 32 40 32-4 32-32 24-62 0-94ZM0-94C-42-72-65-36-65-5-65 42-30 78-12 104H-5C-14 76-32 40-32-4-32-32-24-62 0-94Z" fill={c.cream} />
      <path d={HULL} fill="url(#shade)" />
      <path d="M-74 42C-40 60 40 60 74 42" stroke={coat[1]} strokeOpacity=".28" strokeWidth="3" fill="none" />
      <path d="M-62-44C-50-70-33-80-17-85" stroke="#fff" strokeOpacity=".6" strokeWidth="5" strokeLinecap="round" fill="none" />
      {night && <path d={HULL} fill="url(#lamp)" opacity=".85" />}
      {flyer && (
        <>
          <rect x="-35" y="-40" width="70" height="70" rx="18" fill={c.plate} />
          {flyer.icon ? <image href={flyer.icon} x="-28" y="-33" width="56" height="56" /> : <text y="9" textAnchor="middle" fontSize="38" fontWeight="700" fill="#0b6672">{flyer.letter}</text>}
        </>
      )}
      <path d="M-19 104H19L15 117H-15Z" fill={coat[1]} />
      <path d="M-22 145H22L18 171Q17 175 13 175H-13Q-17 175-18 171Z" fill={c.bask[0]} />
      <path d="M2 145H22L18 171Q17 175 13 175H2Z" fill={c.bask[1]} opacity=".55" />
      <path d="M-20 154H20M-19 163H19M-9 148-7 174M9 148 7 174" stroke={c.bask[1]} strokeWidth="1.3" opacity=".8" />
      <rect x="-25" y="142" width="50" height="7" rx="3.5" fill={c.bask[1]} />
    </>
  )
}

/** The more it holds the bigger it is, within what there is room for. */
const heft = (bytes: number) => Math.min(1.5, 0.55 + Math.sqrt(bytes / 1e9) * 0.28) * 0.92

function Sandbag({ c, bag }: { c: Colours; bag: Bag }) {
  const [x, y] = HANG[bag.id]
  const k = heft(bag.bytes)
  const [face, side] = bag.on ? c.bag : c.off
  return (
    <>
      <path d={`M${Math.sign(x) * 19} 148Q${x * 0.9} ${y - 34} ${x} ${y - 12 * k}`} stroke={c.rope} strokeWidth="1.5" fill="none" />
      {/* Easier to hit than what is drawn. */}
      <circle cx={x} cy={y + 4} r={Math.max(17, 24 * k)} fill="#fff" opacity="0" />
      <g transform={`translate(${x} ${y}) scale(${k})`}>
        <g className="sack">
          <path d="M-6-14H6L3-8C16-3 20 14 12 22 6 26-6 26-12 22-20 14-16-3-3-8Z" fill={face} stroke={bag.on ? undefined : c.rope} strokeOpacity=".45" strokeWidth="1.6" />
          <path d="M6-14 3-8C16-3 20 14 12 22 8 25 2 25 1 25 8 14 6 0 0-8L1-14Z" fill={side} />
          <path d="M-5-8.5H5" stroke={side} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M-10 4c-2 5-1 9 1 12" stroke="#fff" strokeOpacity={bag.on ? 0.6 : 0.35} strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </g>
      </g>
    </>
  )
}

/** What is there, followed by what has just gone, for as long as it takes to leave. */
function useLeaving<T extends { id: string }>(list: T[], how: string): (T & { leaving?: string })[] {
  const [gone, setGone] = useState<(T & { leaving: string })[]>([])
  const was = useRef(list)
  useLayoutEffect(() => {
    const left = was.current.filter((o) => !list.some((n) => n.id === o.id)).map((o) => ({ ...o, leaving: how }))
    was.current = list
    if (!left.length || still() || document.hidden) return
    setGone((g) => [...g, ...left])
    setTimeout(() => setGone((g) => g.filter((o) => !left.includes(o))), how === 'fly' ? 1600 : how === 'fall' ? 900 : 300)
  })
  return [...list, ...gone.filter((g) => !list.some((n) => n.id === g.id))]
}

export function useDark() {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const on = () => setDark(media.matches)
    media.addEventListener('change', on)
    return () => media.removeEventListener('change', on)
  }, [])
  return dark
}

const NONE: never[] = []
export function Scene({ picture, hot, press, style }: { picture: Picture; hot?: string; press?: (id: string) => void; style?: CSSProperties }) {
  const c = useDark() ? NIGHT : DAY
  const { alt, fog = false, trail, fleet } = picture
  const drop = alt * alt * 190
  const high = alt > 0.8
  const bags = useLeaving(picture.bags ?? NONE, picture.falls ? 'fall' : 'fade')
  // A balloon keeps its place in the sky while others come and go.
  const seats = useRef<string[]>([])
  const flying = (fleet ?? NONE).slice(0, ROOM)
  if (fleet) {
    const kept = seats.current.map((id) => (flying.some((f) => f.id === id) ? id : ''))
    for (const f of flying) if (!kept.includes(f.id)) kept[kept.indexOf('') < 0 ? kept.length : kept.indexOf('')] = f.id
    seats.current = kept
  }
  const seat = useRef(new Map<string, number>())
  seats.current.forEach((id, i) => id && seat.current.set(id, i))
  const flyers = useLeaving(flying, fleet ? 'fly' : 'fade')
  const cls = (id: string, leaving?: string) => [leaving ?? '', id === hot && !leaving ? 'hot' : ''].join(' ')
  const cloud = (x: number, y: number, k: number, o?: number, show?: boolean) => <Part x={x} y={y} k={k} show={show}><Cloud c={c} o={o} /></Part>
  const hill = (d: string, fill: string, by: number, trees?: boolean) => (
    <Part y={drop * by}>
      <path d={d} fill={fill} />
      {trees && TREES.map(([x, y, k]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${k})`}>
          <path d="M0-44 16-10H-16ZM0-28 20 8H-20Z" fill={c.tree[0]} />
          <path d="M0-44 16-10H0ZM0-28 20 8H0ZM-2.5 8h5v8h-5z" fill={c.tree[1]} />
        </g>
      ))}
    </Part>
  )
  return (
    <svg className="scene" viewBox="0 0 1080 740" aria-hidden data-hot={hot && (bags.some((b) => b.id === hot) || flyers.some((f) => f.id === hot)) ? '' : undefined} style={style}>
      <defs>
        <linearGradient id="sky" x2="0" y2="1">{c.sky.map((s, i) => <stop key={s} offset={i / 3} stopColor={s} />)}</linearGradient>
        <radialGradient id="halo"><stop stopColor={c.halo[0] as string} stopOpacity={c.halo[1]} /><stop offset="1" stopColor={c.halo[0] as string} stopOpacity="0" /></radialGradient>
        <radialGradient id="lamp"><stop stopColor="#ffce7a" stopOpacity=".7" /><stop offset="1" stopColor="#ffce7a" stopOpacity="0" /></radialGradient>
        <linearGradient id="shade"><stop offset=".3" stopColor="#7a1c0c" stopOpacity="0" /><stop offset="1" stopColor="#7a1c0c" stopOpacity={c.dusk} /></linearGradient>
      </defs>
      <rect x="-700" width="4700" height="740" fill="url(#sky)" />
      {c === NIGHT && STARS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff" opacity=".75" />)}
      <Part x={84} y={470 - alt * 100}>
        <circle r="130" fill="url(#halo)" />
        {c === NIGHT ? <path d="M8-23A24 24 0 1 0 23 9 20 20 0 0 1 8-23Z" fill="#f4ecd6" /> : <circle r="34" fill="#fffaf0" />}
      </Part>
      {cloud(62, 404 + drop * 0.12, 0.56, 0.7)}
      {cloud(402, 352 + drop * 0.1, 0.52, 0.8)}
      {hill(HILLS.far, c.far, 0.55)}
      {cloud(408, 572 + drop * 0.4, 0.78)}
      {cloud(36, 594 + drop * 0.4, 0.86)}
      {hill(HILLS.mid, c.mid, 0.75)}
      {hill(HILLS.near, c.near, 1, true)}
      {hill(HILLS.front, c.front, 0.9)}
      <Part show={high} y={high ? 0 : 120}>
        {[[330, 676, 1.3], [78, 690, 1.5], [214, 722, 1.5], [430, 726, 1.3], [-150, 706, 1.6]].map(([x, y, k]) => <g key={x} transform={`translate(${x} ${y}) scale(${k})`}><Cloud c={c} /></g>)}
      </Part>
      <Part show={high}>
        {[[356, 356, 0.8], [388, 372, 0.6], [376, 338, 0.5]].map(([x, y, k]) => <path key={x} transform={`translate(${x} ${y}) scale(${k})`} d="M-14-5C-8-9-3-6 0 0 3-6 8-9 14-5" fill="none" stroke={c.bird} strokeWidth="2.6" strokeLinecap="round" />)}
      </Part>
      {trail && (
        <g className="stops">
          <path d="M22 678C84 664 118 640 160 622 206 603 246 600 300 582" fill="none" stroke={c.ink} strokeOpacity=".55" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 8" />
          {trail.map((n, i) => {
            const [x, y] = STOPS[STOPS.length - trail.length + i]
            return (
              <g key={x}>
                <circle cx={x} cy={y} r="6" fill={c.bag[0]} stroke={c.plate} strokeWidth="2.5" />
                <text x={x} y={y - 15} textAnchor="middle" fontSize="13" fontWeight="600" fill={c.ink}>{n}</text>
              </g>
            )
          })}
        </g>
      )}
      {flyers.map((f) => {
        const at = seat.current.get(f.id) ?? 0
        const [x, y, k] = FLEET[at]
        return (
          <Part key={f.id} x={x} y={y} k={k} cls={`flyer ${cls(f.id, f.leaving)}`} data-link={f.leaving ? undefined : f.id} onClick={f.leaving ? undefined : () => press?.(f.id)}>
            <Balloon c={c} coat={c.coats[at]} flyer={f} />
          </Part>
        )
      })}
      {!fleet && (
        <Part {...(trail ? { x: 306, y: 440, k: 0.8 } : { x: 246, y: 505 - alt * 105, k: 0.94 })} cls="craft">
          <g className="sway">
            {bags.map((b) => (
              <g key={b.id} className={`bag ${cls(b.id, b.leaving)}`} data-link={b.leaving ? undefined : b.id} onClick={b.leaving ? undefined : () => press?.(b.id)}>
                <Sandbag c={c} bag={b} />
              </g>
            ))}
            <Balloon c={c} />
          </g>
        </Part>
      )}
      <Part show={fog}>
        {[[112, 646, 1.2], [376, 656, 1.3], [238, 712, 1.7], [-130, 690, 1.5]].map(([x, y, k]) => <g key={x} transform={`translate(${x} ${y}) scale(${k})`}><Cloud c={c} /></g>)}
      </Part>
      {cloud(392, 708 + drop * 0.6, 1.05, 0.96, !fog && !high && !trail)}
    </svg>
  )
}
