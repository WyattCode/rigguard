import { useCallback, useEffect, useState } from 'react'
import type { Api, CleanId, Disk } from '../shared/types'
import { BackgroundPage, type Load } from './BackgroundPage'
import { CleanPage, type Clean } from './CleanPage'
import { Icon } from './Icon'
import { LogPage, type Log } from './LogPage'
import { SpacePage, type Scan } from './SpacePage'

declare global {
  interface Window {
    isweep: Api
  }
}

type Page = 'space' | 'background' | 'clean' | 'log'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function App() {
  const [page, setPage] = useState<Page>('space')
  const [disk, setDisk] = useState<Disk | null>(null)
  const [scan, setScan] = useState<Scan>({ step: 'idle' })
  const [load, setLoad] = useState<Load | null>(null)
  const [queued, setQueued] = useState<string[]>([])
  const [clean, setClean] = useState<Clean | null>(null)
  const [log, setLog] = useState<Log | null>(null)
  const [settings, setSettings] = useState(false)

  useEffect(() => {
    void window.isweep.disk().then(setDisk)
    const offProgress = window.isweep.onProgress((id) =>
      setScan((s) => (s.step === 'running' ? { step: 'running', done: [...s.done, id] } : s)),
    )
    const offMenu = window.isweep.onOpenSettingsMenu(() => setSettings(true))
    return () => {
      offProgress()
      offMenu()
    }
  }, [])

  const analyze = useCallback(() => {
    setScan({ step: 'running', done: [] })
    window.isweep.analyze().then(
      (result) => setScan({ step: 'done', result }),
      (e) => setScan({ step: 'failed', message: message(e) }),
    )
  }, [])

  const reload = useCallback(() => {
    setLoad({ step: 'loading' })
    window.isweep.background().then(
      (list) => setLoad({ step: 'done', list }),
      (e) => setLoad({ step: 'failed', message: message(e) }),
    )
  }, [])

  const reloadClean = useCallback(() => {
    setClean({ step: 'loading' })
    window.isweep.cleanScan().then(
      // Only crash reports and stale logs are ticked to begin with.
      (items) => setClean({ step: 'ready', items, picked: items.filter((i) => i.id === 'logs' && i.bytes > 0).map((i) => i.id) }),
      (e) => setClean({ step: 'failed', message: message(e) }),
    )
  }, [])

  const reloadLog = useCallback(() => {
    window.isweep.records().then(
      (entries) => setLog({ step: 'done', entries }),
      (e) => setLog({ step: 'failed', message: message(e) }),
    )
  }, [])

  useEffect(() => {
    if (page === 'background' && !load) reload()
    if (page === 'clean' && !clean) reloadClean()
  }, [page, load, clean, reload, reloadClean])

  // The record is read each time it is opened: other pages add to it.
  useEffect(() => {
    if (page === 'log') reloadLog()
  }, [page, reloadLog])

  const toggleClean = (id: CleanId) =>
    setClean((c) => (c?.step === 'ready' ? { ...c, picked: c.picked.includes(id) ? c.picked.filter((p) => p !== id) : [...c.picked, id] } : c))

  const startClean = async () => {
    if (clean?.step !== 'ready') return
    setClean({ ...clean, step: 'working' })
    try {
      const before = await window.isweep.disk()
      const outcomes = await window.isweep.clean(clean.picked)
      const after = await window.isweep.disk()
      setDisk(after)
      // The analysis and the background list are out of date now.
      setScan({ step: 'idle' })
      setLoad(null)
      setClean({ step: 'done', outcomes, before, after })
    } catch (e) {
      setClean({ step: 'failed', message: message(e) })
    }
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
          <SpacePage disk={disk} scan={scan} analyze={analyze} openAccess={() => void window.isweep.openSettings('fullDisk')} openClean={() => setPage('clean')} />
        )}
        {page === 'background' && (
          <BackgroundPage load={load ?? { step: 'loading' }} reload={reload} queued={queued} setQueued={setQueued} close={(ids) => window.isweep.close(ids)} openRecords={() => setPage('log')} />
        )}
        {page === 'clean' && (
          <CleanPage clean={clean ?? { step: 'loading' }} toggle={toggleClean} start={() => void startClean()} reload={reloadClean} openRecords={() => setPage('log')} />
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
    </div>
  )

  function closeSettings() {
    setSettings(false)
  }
}

function Settings({ close }: { close: () => void }) {
  const [access, setAccess] = useState<boolean | null | undefined>(undefined)
  useEffect(() => {
    const check = () => void window.isweep.fullDiskAccess().then(setAccess)
    check()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    // The switch is flipped in System Settings; look again when the window comes back.
    window.addEventListener('focus', check)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('focus', check)
      window.removeEventListener('keydown', onKey)
    }
  }, [close])
  const text = access === undefined ? '正在检查…' : access === null ? '无法确认' : access ? '已授予' : '未授予'
  return (
    <div className="dim" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="设置">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h2>设置</h2>
          <button type="button" className="quiet" autoFocus onClick={close}>完成</button>
        </div>
        <div className="item">
          <div>
            <strong>完全磁盘访问权限：{text}</strong>
            <div className="mut">用来统计废纸篓等受保护的位置。改动后需要退出并重新打开 iSweep。</div>
          </div>
          <button type="button" className="quiet" onClick={() => void window.isweep.openSettings('fullDisk')}>系统设置</button>
        </div>
        <div className="item">
          <div>
            <strong>改动只在你确认后进行</strong>
            <div className="mut">删掉的文件不能恢复；关掉的后台项可以在“记录”里恢复。iSweep 不联网。</div>
          </div>
        </div>
      </div>
    </div>
  )
}
