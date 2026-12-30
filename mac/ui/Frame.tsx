import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react'
import { still } from './glass'
import { Icon } from './Icon'

export type PageId = 'space' | 'background' | 'log'

/** Which page is up and how to get to another. `locked`: a clean is running, and nothing else may start. */
export const Nav = createContext<{ page: PageId; go: (page: PageId) => void; locked: boolean }>({ page: 'space', go: () => {}, locked: false })

const TABS: [PageId, string][] = [
  ['space', '空间'],
  ['background', '后台项'],
  ['log', '记录'],
]

/** How far apart two tabs are. */
const STEP = 80
/** Where the glass was on the page before this one: every page draws its own toolbar. */
let wasAt: number | null = null

/** The glass under the name of the page that is up. On its way to another it lifts off and bends the names it passes over. */
function Thumb({ at }: { at: number }) {
  const el = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const from = wasAt
    wasAt = at
    if (from === null || from === at || still()) return
    const thumb = el.current!
    thumb.classList.add('moving')
    const run = thumb.animate(
      [
        { transform: `translateX(${from * STEP}px)`, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
        { transform: `translateX(${(from + (at - from) * 0.62) * STEP}px) scale(1.26, 1.22)`, offset: 0.42, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
        { transform: `translateX(${at * STEP}px) scale(0.95, 1.04)`, offset: 0.78, easing: 'ease-out' },
        { transform: `translateX(${at * STEP}px)` },
      ],
      { duration: 460 },
    )
    const rest = () => thumb.classList.remove('moving')
    run.onfinish = rest
    run.oncancel = rest
    return () => run.cancel()
  }, [at])
  return <i ref={el} className="thumb" style={{ transform: `translateX(${at * STEP}px)` }} aria-hidden />
}

interface Props {
  /** What this page is, not the name of the app. */
  title: string
  /** The page's actions, at the trailing end of the toolbar; the main one last. */
  tools?: ReactNode
  /** Given on a page one level down: where the back button leads. */
  back?: () => void
  /** One centred column instead of the ring and a column. */
  single?: boolean
  children?: ReactNode
}

/** The window every page shares: a toolbar to drag it by, with everything that can be done in it, then the page. */
export function Frame({ title, tools, back, single, children }: Props) {
  const { page, go, locked } = useContext(Nav)
  return (
    <div className="frame">
      <header className="tb">
        <div className="l">
          {back && (
            <button type="button" className="gb icon" aria-label="返回" data-first onClick={back}>
              <Icon name="back" size={16} />
            </button>
          )}
          <h1 className="title">{title}</h1>
        </div>
        <nav className="seg" aria-label="主导航">
          <Thumb at={TABS.findIndex(([id]) => id === page)} />
          {TABS.map(([id, name]) => (
            <button key={id} type="button" aria-current={page === id ? 'page' : undefined} aria-disabled={(locked && page !== id) || undefined} onClick={() => go(id)}>
              {name}
            </button>
          ))}
        </nav>
        <div className="r">{tools}</div>
      </header>
      <main className={single ? 'body single' : 'body'}>{children}</main>
    </div>
  )
}
