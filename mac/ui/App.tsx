import { useCallback, useEffect, useState } from 'react'
import type { Api, Disk } from '../shared/types'
import { BackgroundPage, type Load } from './BackgroundPage'
import { Icon } from './Icon'
import { SpacePage, type Scan } from './SpacePage'

declare global {
  interface Window {
    isweep: Api
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function App() {
  const [page, setPage] = useState<'space' | 'background'>('space')
  const [disk, setDisk] = useState<Disk | null>(null)
  const [scan, setScan] = useState<Scan>({ step: 'idle' })
  const [load, setLoad] = useState<Load | null>(null)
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

  useEffect(() => {
    if (page === 'background' && !load) reload()
  }, [page, load, reload])

  const tabs = [
    ['space', '空间'],
    ['background', '后台项'],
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
        {page === 'space' ? (
          <SpacePage disk={disk} scan={scan} analyze={analyze} openAccess={() => void window.isweep.openSettings('fullDisk')} />
        ) : (
          <BackgroundPage load={load ?? { step: 'loading' }} reload={reload} />
        )}
      </main>
      {settings && <Settings close={() => setSettings(false)} />}
    </div>
  )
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
            <strong>只读版</strong>
            <div className="mut">只查看大小和后台项，不删除、不关闭任何东西，也不联网。</div>
          </div>
        </div>
      </div>
    </div>
  )
}
