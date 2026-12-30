import { createContext, useContext, type ReactNode } from 'react'
import { Icon } from './Icon'

export type PageId = 'space' | 'background' | 'log'

/** Which page is up and how to get to another. `locked`: a clean is running, and nothing else may start. */
export const Nav = createContext<{ page: PageId; go: (page: PageId) => void; locked: boolean }>({ page: 'space', go: () => {}, locked: false })

const TABS: [PageId, string][] = [
  ['space', '空间'],
  ['background', '后台项'],
  ['log', '记录'],
]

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
