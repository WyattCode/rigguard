import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { onAccess } from './access'
import type { Api, CategoryId, CleanId, CleanItem, Disk } from '../shared/types'
import { BackgroundPage, type Load } from './BackgroundPage'
import { CleanPage, type Clean } from './CleanPage'
import { Icon } from './Icon'
import { LogPage, type Log } from './LogPage'
import { Sheet } from './Sheet'
import { sizeText } from './format'
import { spoken, SpacePage, type Scan } from './SpacePage'

declare global {
  interface Window {
    isweep: Api
  }
}

type Page = 'space' | 'background' | 'clean' | 'log'

// Electron puts its own words in front of what the main process said.
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function App() {
  const [page, setPage] = useState<Page>('space')
  const [disk, setDisk] = useState<Disk | null>(null)
  const [scan, setScan] = useState<Scan>({ step: 'idle' })
  const [load, setLoad] = useState<Load | null>(null)
  const [queued, setQueued] = useState<string[]>([])
  const [clean, setClean] = useState<Clean | null>(null)
  const [log, setLog] = useState<Log | null>(null)
  const [settings, setSettings] = useState(false)
  /** Read out by a screen reader: the numbers on screen change too often to be announced themselves. */
  const [said, setSaid] = useState('')
  const scanStep = useRef(scan.step)
  scanStep.current = scan.step

  useEffect(() => {
    void window.isweep.disk().then(setDisk)
    const offProgress = window.isweep.onProgress((p) => {
      if (p.done && scanStep.current === 'running') setSaid(spoken(p))
      setScan((s) => {
        if (s.step !== 'running') return s
        return p.done ? { ...s, done: [...s.done, p], now: undefined } : { ...s, now: p }
      })
    })
    const offMenu = window.isweep.onOpenSettingsMenu(() => setSettings(true))
    return () => {
      offProgress()
      offMenu()
    }
  }, [])

  const reload = useCallback(() => {
    setLoad({ step: 'loading' })
    window.isweep.background().then(
      (list) => setLoad({ step: 'done', list }),
      (e) => setLoad({ step: 'failed', message: message(e) }),
    )
  }, [])

  /** What was ticked, kept across rescans. Null until something has been shown. */
  const picks = useRef<CleanId[] | null>(null)
  const cleanScans = useRef(0)

  // Only crash reports and stale logs are ticked to begin with.
  const show = useCallback((items: CleanItem[]) => {
    const wanted = picks.current ?? ['logs']
    const picked = items.filter((i) => wanted.includes(i.id) && i.count > 0).map((i) => i.id)
    picks.current = picked
    setClean({ step: 'ready', items, picked, refreshing: false })
    return picked.length
  }, [])

  /** True while the clean page is asking for confirmation: its numbers must not change underneath. */
  const confirming = useRef(false)
  /** Access changed while that was so; the list is measured again afterwards. */
  const accessWaiting = useRef(false)

  const reloadClean = useCallback(() => {
    const no = ++cleanScans.current
    accessWaiting.current = false
    // What was there stays on screen while it is measured again.
    setClean((c) => (c?.step === 'ready' ? { ...c, refreshing: true } : { step: 'loading' }))
    window.isweep.cleanScan().then(
      (items) => no === cleanScans.current && show(items),
      (e) => no === cleanScans.current && setClean({ step: 'failed', message: message(e) }),
    )
  }, [show])

  /** Measures again right before asking, so the numbers confirmed are the numbers deleted. */
  const recheckClean = async () => {
    const no = ++cleanScans.current
    try {
      const items = await window.isweep.cleanScan()
      if (no !== cleanScans.current) return false
      return show(items) > 0
    } catch (e) {
      if (no === cleanScans.current) setClean({ step: 'failed', message: message(e) })
      // The error stays up; 重新查看 measures again.
      accessWaiting.current = false
      return false
    }
  }

  const current = useRef(page)
  current.current = page
  const cleanStep = useRef(clean?.step)
  cleanStep.current = clean?.step
  // Access granted in System Settings changes what can be read.
  useEffect(
    () =>
      window.isweep.onAccessChanged(() => {
        const then = onAccess(cleanStep.current, confirming.current)
        if (then === 'reload') reloadClean()
        else if (then === 'later') accessWaiting.current = true
      }),
    [reloadClean],
  )
  const afterConfirm = useCallback(() => {
    if (accessWaiting.current && cleanStep.current === 'ready') reloadClean()
  }, [reloadClean])
  const analyses = useRef(0)
  const analyze = useCallback(() => {
    const no = ++analyses.current
    setScan({ step: 'running', done: [], since: Date.now() })
    window.isweep.analyze().then(
      (result) => {
        if (no !== analyses.current) return
        // Stopped from somewhere else, by a clean for one.
        if (!result) return setScan({ step: 'idle' })
        setScan({ step: 'done', result })
        setSaid(`分析完成，已使用 ${sizeText(result.total - result.free)}`)
        // So each card can say how much of it can be cleaned. Not while the clean page is in use.
        if (current.current !== 'clean') reloadClean()
      },
      (e) => no === analyses.current && setScan({ step: 'failed', message: message(e) }),
    )
  }, [reloadClean])

  const cancelAnalysis = useCallback(() => {
    analyses.current++
    void window.isweep.cancelAnalysis()
    setScan({ step: 'idle' })
    setSaid('已取消分析')
  }, [])

  const reloadLog = useCallback(() => {
    window.isweep.records().then(
      (entries) => setLog({ step: 'done', entries }),
      (e) => setLog({ step: 'failed', message: message(e) }),
    )
  }, [])

  useEffect(() => {
    if (page === 'background' && !load) reload()
  }, [page, load, reload])

  // Files come and go, so the sizes are measured each time the page is opened.
  useEffect(() => {
    if (page === 'clean') reloadClean()
  }, [page, reloadClean])

  // The record is read each time it is opened: other pages add to it.
  useEffect(() => {
    if (page === 'log') reloadLog()
  }, [page, reloadLog])

  const toggleClean = (id: CleanId) => {
    if (clean?.step !== 'ready') return
    const picked = clean.picked.includes(id) ? clean.picked.filter((p) => p !== id) : [...clean.picked, id]
    picks.current = picked
    setClean({ ...clean, picked })
  }

  const startClean = async () => {
    if (clean?.step !== 'ready') return
    // A measurement still under way must not put the list back over the clean.
    cleanScans.current++
    setClean({ step: 'working', items: clean.items, picked: clean.picked })
    try {
      const before = await window.isweep.disk()
      const { outcomes, recorded } = await window.isweep.clean(clean.picked)
      const after = await window.isweep.disk()
      setDisk(after)
      picks.current = null
      setClean({ step: 'done', outcomes, recorded, before, after })
    } catch (e) {
      setClean({ step: 'failed', message: message(e) })
    }
    // Even a failed clean may have changed something. An analysis still running is dropped, here and in the main
    // process: a clean that was refused before it began does not stop it there.
    analyses.current++
    void window.isweep.cancelAnalysis()
    setScan({ step: 'idle' })
    setLoad(null)
  }

  /** How much of each analysis card the clean page could remove; nothing while that is not known. */
  const cleanable = (): Partial<Record<CategoryId, number>> => {
    if (clean?.step !== 'ready') return {}
    const sum = (ids: CleanId[]) => {
      const found = clean.items.filter((i) => ids.includes(i.id) && i.state !== 'absent')
      return found.some((i) => i.state === 'denied') ? undefined : found.reduce((n, i) => n + i.bytes, 0)
    }
    return { dev: sum(['devcache', 'simulators']), cache: sum(['logs', 'browser']), trash: sum(['trash']) }
  }

  const tabs = [
    ['space', '空间'],
    ['background', '后台项'],
    ['clean', '清理'],
    ['log', '记录'],
  ] as const

  return (
    <div className="app">
      <header>
        <nav className="tabs" aria-label="主导航">
          {tabs.map(([id, title]) => (
            <button key={id} type="button" className="tab" aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
              {title}
            </button>
          ))}
        </nav>
        <button type="button" className="gear" aria-label="设置" onClick={() => setSettings(true)}>
          <Icon name="gear" />
        </button>
      </header>
      <main>
        {page === 'space' && (
          <SpacePage disk={disk} scan={scan} cleanable={cleanable()} analyze={analyze} cancel={cancelAnalysis} openAccess={openAccess} openClean={() => setPage('clean')} />
        )}
        {page === 'background' && (
          <BackgroundPage load={load ?? { step: 'loading' }} reload={reload} queued={queued} setQueued={setQueued} close={(ids) => window.isweep.close(ids)} openRecords={() => setPage('log')} openClean={() => setPage('clean')} />
        )}
        {page === 'clean' && (
          <CleanPage clean={clean ?? { step: 'loading' }} toggle={toggleClean} recheck={recheckClean} start={() => void startClean()} reload={reloadClean} openRecords={() => setPage('log')} openAccess={openAccess} confirming={confirming} afterConfirm={afterConfirm} />
        )}
        {page === 'log' && (
          <LogPage
            log={log ?? { step: 'loading' }}
            reload={reloadLog}
            restore={async (id) => {
              const change = await window.isweep.restore(id)
              setLoad(null)
              return change
            }}
          />
        )}
      </main>
      {settings && <Settings close={closeSettings} />}
      {/* Outside the app's own root: that goes deaf to screen readers whenever a sheet is up. */}
      {createPortal(<div className="sr" role="status">{said}</div>, document.body)}
    </div>
  )

  function closeSettings() {
    setSettings(false)
  }
  function openAccess() {
    void window.isweep.openAccessGuide()
  }
}

function Settings({ close }: { close: () => void }) {
  const [access, setAccess] = useState<boolean | null | undefined>(undefined)
  useEffect(() => {
    const check = () => void window.isweep.fullDiskAccess().then(setAccess)
    check()
    // The switch is flipped in System Settings; look again when the window comes back.
    window.addEventListener('focus', check)
    const off = window.isweep.onAccessChanged(check)
    return () => {
      window.removeEventListener('focus', check)
      off()
    }
  }, [])
  const text = access === undefined ? '正在检查…' : access === null ? '无法确认' : access ? '已授予' : '未授予'
  return (
    <Sheet title="设置" onClose={close} backdropCloses actions={<button type="button" className="primary wide" autoFocus onClick={close}>完成</button>}>
      <div className="items">
        <div className="item">
          <div>
            <strong>完全磁盘访问权限：{text}</strong>
            <div className="mut">用来读取废纸篓等受保护的位置。不授予也能用其他功能。改动后需要退出并重新打开 iSweep。</div>
          </div>
          {access !== true && <button type="button" className="quiet" onClick={() => void window.isweep.openAccessGuide()}>去授权</button>}
        </div>
        <div className="item">
          <div>
            <strong>改动只在你确认后进行</strong>
            <div className="mut">删掉的文件不能恢复；关掉的后台项可以在“记录”里恢复。iSweep 不联网。</div>
          </div>
        </div>
        <div className="item">
          <div>
            <strong>iSweep {window.isweep.version}</strong>
            <div className="mut">预览版，没有自动更新。</div>
          </div>
        </div>
      </div>
    </Sheet>
  )
}
