import { useEffect, useState, type ReactNode } from 'react'
import type { GuideInfo, GuidePlace, GuideStep } from '../shared/types'
import { Icon } from './Icon'
import { Scene } from './Scene'

/** The three parts a person goes through, and what macOS 27.3 asks for in each, one click or drag at a time. */
const PARTS: { name: string; steps: number }[] = [
  { name: '找到并添加', steps: 3 },
  { name: '确认', steps: 3 },
  { name: '完成', steps: 1 },
]
/** A title is what to do, then the thing to do it to, which is the part set apart on the card. */
interface Step { part: number; title: [string, string, string?]; hint?: string }
const STEPS = (name: string): Step[] => [
  { part: 0, title: ['点开', '完全磁盘访问权限'], hint: '在“隐私与安全性”这一页里' },
  { part: 0, title: ['点一下', '加号 +'], hint: '在应用列表的下面' },
  { part: 0, title: ['把 ', `${name} 图标`, '拖进去'], hint: '然后点“添加”' },
  { part: 1, title: ['点', '绕过系统保护'], hint: '灰色按钮' },
  { part: 1, title: ['点', '打开完全磁盘访问'], hint: '在左下角，加载完成后才能点' },
  { part: 1, title: ['输入', '电脑密码'], hint: `再点“修改设置”。密码由系统处理，${name} 看不到` },
  { part: 2, title: ['点', '现在退出'], hint: `${name} 会自动重新打开` },
]
const plain = (step: Step) => step.title.join('')
// Steps 1 and 2 look the same from outside: both are the list with no dialog over it.
const DIALOG_STEP = { picker: 3, bypass: 4, confirm: 5, password: 6, quit: 7 }
const order = (step: GuideStep) => (step === 'list' ? 0 : DIALOG_STEP[step])

/** Stands on the thing to click. */
const Pointer = () => (
  <svg className="g-cur" width="22" height="26" viewBox="0 0 26 30">
    <path d="M3 2 L3 23 L9 18 L13 27 L17.5 25 L13.5 16.5 L21 16 Z" fill="#fff" stroke="#111" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
)
/** The one thing in a picture that is to be clicked: the only part with words on it. */
const Target = ({ kind, children }: { kind: string; children: ReactNode }) => (
  <span className={`g-target ${kind}`}>
    {children}
    <Pointer />
  </span>
)
/** Text that is beside the point, drawn as a bar. */
const Line = ({ w }: { w: number }) => <i className="g-sk" style={{ width: w }} />
const Row = ({ w }: { w: number }) => (
  <div className="g-row">
    <i className="g-sq" />
    <Line w={w} />
  </div>
)

/**
 * The card that follows System Settings while the user grants Full Disk Access. It shows only what
 * to do with what System Settings has on screen.
 */
export function Guide() {
  const [info, setInfo] = useState<GuideInfo | null>(null)
  // true: readable. false: refused. null: could not tell.
  const [access, setAccess] = useState<boolean | null | undefined>(undefined)
  /** A clean is running, so iSweep was not restarted. */
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!held) return
    const timer = setTimeout(() => setHeld(false), 8000)
    return () => clearTimeout(timer)
  }, [held])

  const [place, setPlace] = useState<GuidePlace>({ side: 'right', step: 'list' })
  useEffect(() => {
    const timer = setInterval(() => void window.isweep.guidePlace().then(setPlace), 250)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    void window.isweep.guideInfo().then(setInfo)
    const check = () =>
      void window.isweep.fullDiskAccess().then((now) => {
        setAccess(now)
        if (now !== true) return
        // Nothing more to wait for.
        clearInterval(timer)
        void window.isweep.accessGranted()
      })
    // The change is made in another app, so keep looking until it shows.
    const timer = setInterval(check, 1500)
    check()
    return () => clearInterval(timer)
  }, [])

  const [shown, setShown] = useState<GuideStep>('list')
  /** The person is past the row that opens the list. */
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (place.step !== 'list') setOpened(true)
    if (place.step === shown) return
    // Forward at once. Back only if it lasts: a dialog closing can uncover the one before it, or
    // nothing at all, for a moment before the next one opens.
    if (order(place.step) > order(shown)) return setShown(place.step)
    const timer = setTimeout(() => setShown(place.step), 1500)
    return () => clearTimeout(timer)
  }, [place.step, shown])

  // Nothing left to do on the card: put it away, which brings the main window back. Never while
  // System Settings still has a dialog up: the main window would land on top of it. The wait is long
  // enough for the "quit and reopen" alert to be noticed first.
  const step = info?.plus ? shown : 'list'
  useEffect(() => {
    if (access !== true || step !== 'list') return
    const timer = setTimeout(() => void window.isweep.closeAccessGuide(), 2500)
    return () => clearTimeout(timer)
  }, [access, step])

  if (!info) return null
  const name = info.name
  // Where System Settings is from wherever the card ended up: what is dragged goes that way.
  const toward = place.side === 'right' ? 'left' : place.side === 'left' ? 'right' : 'up'
  const done = access === true && step === 'list'
  const steps = STEPS(name)
  const current = step === 'list' ? (opened ? 2 : 1) : DIALOG_STEP[step]
  const now: Step = info.plus ? steps[current - 1] : { part: 0, title: ['把 ', `${name} 图标`, '拖进列表'], hint: '然后打开它的开关' }
  // The entry of an earlier build has to go first: the list does not take the same app twice. Said where
  // the list is on screen, and as more than a footnote: without it nothing after this step works.
  const stale = info.old && (!info.plus || current === 2)

  const appIcon = info.icon ? <img src={info.icon} alt="" draggable={false} /> : <span className="appicon" aria-hidden>{name.slice(0, 1)}</span>
  // The app itself, to drag into what takes it: the file window, or on older macOS the list.
  const drag = (
    <div className={`g-drag ${toward}`}>
      <div
        className="g-app"
        role="img"
        draggable
        aria-label={`按住把 ${name} 拖过去`}
        onDragStart={(e) => {
          e.preventDefault()
          window.isweep.dragApp()
        }}
      >
        {appIcon}
        <span>按住拖动</span>
        <Pointer />
      </div>
      <svg className="g-path" width="54" height="30" viewBox="0 0 64 34" aria-hidden>
        <path d="M4 26 C20 4, 42 4, 56 19" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="2 8" />
        <path d="M48 20 L58 22 L59 11" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="g-drop" aria-hidden>
        <Line w={48} />
        <Line w={36} />
        {info.plus && <b className="g-btn blue">添加</b>}
      </div>
    </div>
  )
  // What System Settings has on screen for the step at hand.
  const pictures = [
    <div className="g-win" aria-hidden>
      <Row w={90} />
      {/* The link stops one page short, so the row to click is drawn as it looks there. */}
      <Target kind="g-row on">
        <span className="g-disk"><Icon name="disk" size={13} w={2} /></span>
        完全磁盘访问权限
      </Target>
      <Row w={118} />
    </div>,
    // macOS 27.3 does not take an app dropped on the list, so there it is added with +.
    <div className="g-win" aria-hidden>
      <Row w={120} />
      <Row w={84} />
      <div className="g-tools">
        <Target kind="g-key hit">+</Target>
        <b className="g-key">−</b>
      </div>
    </div>,
    drag,
    <div className="g-win g-dialog" aria-hidden>
      {appIcon}
      <Line w={140} />
      <Line w={100} />
      <div className="g-btns">
        <Target kind="g-btn hit">绕过系统保护</Target>
        <b className="g-btn ghost push" />
        <b className="g-btn ghost blue" />
      </div>
    </div>,
    <div className="g-win g-dialog" aria-hidden>
      <Line w={140} />
      <Line w={180} />
      <Line w={160} />
      <div className="g-btns">
        <Target kind="g-btn hit">打开完全磁盘访问</Target>
        <b className="g-btn ghost push" />
      </div>
    </div>,
    <div className="g-win g-dialog" aria-hidden>
      <Line w={120} />
      <span className="g-field">••••••••</span>
      <Target kind="g-btn blue hit wide">修改设置</Target>
    </div>,
    <div className="g-win g-dialog" aria-hidden>
      <Line w={140} />
      <Line w={100} />
      <div className="g-btns middle">
        <b className="g-btn ghost long" />
        <Target kind="g-btn blue hit">现在退出</Target>
      </div>
    </div>,
  ]
  const spoken = (info.plus ? `第 ${current} 步，共 ${steps.length} 步：${plain(now)}` : plain(now)) + (stale ? `。列表里已有 ${name} 的话，先选中它点减号` : '')

  return (
    <div className="card-guide">
      {/* The same element in every view, so a screen reader hears it change. */}
      <div className="sr" role="status">{done ? '授权完成' : spoken}</div>
      {done ? (
        <>
          <header className="g-top">
            <div className="g-parts" aria-hidden>
              {PARTS.map((part) => <span key={part.name} style={{ '--f': '100%' } as React.CSSProperties}>{part.name}</span>)}
            </div>
          </header>
          <div className="g-hero up"><Scene picture={{ alt: 1 }} /></div>
          <h1 className="g-title">授权完成</h1>
          <p className="g-hint">现在可以查看废纸篓了</p>
          <div className="g-act">
            <button type="button" className="btn pri big" onClick={() => void window.isweep.closeAccessGuide()}>回到 iSweep</button>
          </div>
        </>
      ) : (
        <>
          <header className="g-top">
            {/* The three parts; each fills as its steps are done. Which step of seven this is, only a screen reader is told. */}
            <div className="g-parts" aria-hidden>
              {info.plus ? (
                PARTS.map((part, i) => {
                  const before = PARTS.slice(0, i).reduce((n, p) => n + p.steps, 0)
                  return (
                    <span key={part.name} className={i === now.part ? 'now' : undefined} style={{ '--f': `${Math.max(0, Math.min(1, (current - before) / part.steps)) * 100}%` } as React.CSSProperties}>
                      {part.name}
                    </span>
                  )
                })
              ) : (
                <b>授权</b>
              )}
            </div>
            <button type="button" className="g-close" aria-label="关闭引导" onClick={() => void window.isweep.closeAccessGuide()}>
              <Icon name="close" size={12} w={2.2} />
            </button>
          </header>
          <div className="g-hero" key={info.plus ? current : 0}>{info.plus ? pictures[current - 1] : drag}</div>
          <h1 className="g-title">
            {now.title[0]}
            <em>{now.title[1]}</em>
            {now.title[2]}
          </h1>
          {stale ? (
            <p className="g-note">
              <b>列表里已有 {name}？</b>那是旧版本的授权，已经失效。先选中它点“−”{info.plus ? '，再点“+”。' : '，再拖进去。'}
            </p>
          ) : (
            <p className="g-hint">{info.old && current === 1 ? `${now.hint}。更新后要重新授权一次` : now.hint}</p>
          )}
          <div className="g-act">
            {info.plus && current === 1 ? (
              <button type="button" className="btn pri big" onClick={() => setOpened(true)}>继续</button>
            ) : (
              // Nothing to press here: the card moves on by itself when System Settings does.
              <span className="g-wait">
                <i className="spin" aria-hidden />
                完成后自动进入下一步
              </span>
            )}
          </div>
          <footer className="g-links">
            {held ? (
              <span role="alert" className="bad">{name} 正在清理或更改后台项，请稍后再试。</span>
            ) : (
              <>
                {info.plus && current === 2 && <button type="button" onClick={() => setOpened(false)}>上一步</button>}
                <button type="button" onClick={() => void window.isweep.openAccessSettings()}>打开系统设置</button>
                <button type="button" onClick={() => void window.isweep.relaunch().then((ok) => setHeld(!ok))}>重新打开 {name}</button>
              </>
            )}
          </footer>
        </>
      )}
    </div>
  )
}
