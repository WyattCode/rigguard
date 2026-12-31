import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { Count, Size } from './Size'
import { Icon } from './Icon'
import { Scene } from './Scene'
import { paint, useSky, type Picture, type Standing } from './sky'
import type { PageId } from './trail'

interface Navigation {
  page: PageId
  go: (page: PageId) => void
  /** Along the places one has been, one step at a time. Undefined at the end of them. */
  back?: () => void
  forward?: () => void
  /** To the first page. Undefined on it, and on the other tabs. */
  home?: () => void
  /** What goes on on the first page, wherever one is. */
  task?: 'reading' | 'cleaning'
  /** How many programs have background items that are on. */
  running?: number
}

/** Which page is up and how to get to another. Always possible: nothing that runs locks the window. */
export const Nav = createContext<Navigation>({ page: 'space', go: () => {} })

export const PAGES: [PageId, string][] = [
  ['space', '空间'],
  ['background', '后台项'],
  ['log', '记录'],
]

/** The pages, on glass over the picture, beside the window buttons. */
function Tabs() {
  const { page, go, task, running } = useContext(Nav)
  return (
    <nav className="nav" aria-label="页面">
      <i className="thumb" style={{ translate: `${PAGES.findIndex(([id]) => id === page) * 100}%` }} aria-hidden />
      {PAGES.map(([id, name]) => (
        <button key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
          {name}
          {id === 'space' && page !== 'space' && task && <i className="spin" role="img" aria-label={task === 'reading' ? '正在扫描' : '正在清理'} />}
          {id === 'background' && !!running && <em aria-label={`${running} 个软件开着`}>{running}</em>}
        </button>
      ))}
    </nav>
  )
}

/** The left of the window: the picture, and how things stand in one figure. It stays while pages come and go beside it. */
export function Sky() {
  const { now, picture, press } = useSky()
  const [hot, setHot] = useState<string>()
  // Point at a line and its sandbag or balloon answers, and the other way round.
  useEffect(() => {
    const at = (e: Event) => setHot((e.target as Element | null)?.closest?.<HTMLElement>('[data-link]')?.dataset.link)
    const key = (e: Event) => 'keys' in document.documentElement.dataset && at(e)
    const out = () => setHot(undefined)
    document.addEventListener('pointerover', at)
    document.addEventListener('focusin', key)
    document.documentElement.addEventListener('pointerleave', out)
    return () => {
      document.removeEventListener('pointerover', at)
      document.removeEventListener('focusin', key)
      document.documentElement.removeEventListener('pointerleave', out)
    }
  }, [])
  const twin = picture.bags?.find((b) => b.id === hot) ?? picture.fleet?.find((f) => f.id === hot)
  useLayoutEffect(() => {
    for (const row of document.querySelectorAll<HTMLElement>('.row[data-link]:not([data-slice])')) row.toggleAttribute('data-hot', !!twin && row.dataset.link === hot)
  })
  // The words stay while the pill fades.
  const [said, setSaid] = useState(twin)
  if (twin && twin !== said) setSaid(twin)
  return (
    <>
      <Scene picture={picture} hot={hot} press={press} />
      <div className="grab" />
      <Tabs />
      {now && (
        // Not a live region: the figure changes too often. What is worth hearing is announced from App.
        <div className="now">
          <div className={now.ok ? 'st ok' : 'st'}>
            {now.icon === 'spin' ? <i className="spin" aria-hidden /> : <Icon name={now.icon} size={20} w={2} />}
            {now.text}
          </div>
          <p>{now.cap}</p>
          <div className="fig">{!now.fig ? <>–</> : 'bytes' in now.fig ? <Size key={now.cap} {...now.fig} split /> : <Count key={now.cap} {...now.fig} />}</div>
          <p>{now.line}</p>
        </div>
      )}
      <div className={twin ? 'cap on' : 'cap'} aria-hidden>
        <b>{said?.name}</b>
        <span>{said?.text}</span>
      </div>
    </>
  )
}

interface Props {
  title: ReactNode
  line?: ReactNode
  /** What the left of the window shows meanwhile. */
  now: Standing
  picture: Picture
  press?: (id: string) => void
  /** Beside 设置, at the top. */
  tools?: ReactNode
  /** Always in sight below the list: a word on what happens, and the one main button. */
  foot?: ReactNode
  /** Something new is on the page: it comes in again. */
  view?: string
  children?: ReactNode
}

/** An action at the top of a page. */
export const Tool = ({ label, doing, hint, act, first }: { label: string; /** What to say while it is at work. */ doing?: string | false; hint?: string; act: () => void; /** Where the keyboard goes when what it was on is gone. */ first?: boolean }) => (
  <button type="button" className="tool" data-first={first || undefined} title={hint} aria-busy={!!doing || undefined} aria-disabled={!!doing || undefined} onClick={act}>
    {doing ? <i className="spin" aria-hidden /> : <Icon name="again" size={17} w={2} />}
    {doing || label}
  </button>
)

/** What every page shares: the sheet beside the picture, with the way back at the top and the main button at the bottom. */
export function Frame({ title, line, now, picture, press, tools, foot, view = '', children }: Props) {
  const { back, forward, home } = useContext(Nav)
  useLayoutEffect(() => paint({ now, picture, press }))
  return (
    <section className="pane">
      <header className="bar0">
        {/* On every page, in the same place, and they always mean the same: where one was before, and after. */}
        <div className="hist" role="group" aria-label="前后浏览">
          <button type="button" aria-label="返回" title="返回（⌘[）" data-back aria-disabled={!back || undefined} onClick={back}>
            <Icon name="back" size={18} w={2.2} />
          </button>
          <button type="button" aria-label="前进" title="前进（⌘]）" aria-disabled={!forward || undefined} onClick={forward}>
            <Icon name="next" size={18} w={2.2} />
          </button>
        </div>
        {home && (
          <button type="button" className="tool home" onClick={home}>
            <Icon name="home" size={17} w={2} />
            首页
          </button>
        )}
        <div className="r">
          {tools}
          <button type="button" className="tool" title="设置（⌘,）" onClick={() => void window.isweep.openPreferences()}>
            <Icon name="gear" size={17} />
            设置
          </button>
        </div>
      </header>
      <main className="main">
        <div className="in" key={view}>
          <div className="head">
            <h1>{title}</h1>
            {line && <p>{line}</p>}
          </div>
          {children}
        </div>
      </main>
      {foot && <footer className="foot">{foot}</footer>}
    </section>
  )
}
