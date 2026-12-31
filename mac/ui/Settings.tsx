import { useEffect, useState } from 'react'
import type { Look } from '../shared/types'
import { authorize } from './access'
import { Tile } from './Rows'

const LOOKS: [Look, string][] = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
]

/** The Settings window, opened from the app menu like on any Mac. What is chosen holds at once; there is nothing to save. */
export function Settings() {
  const [look, setLook] = useState<Look>('system')
  const [access, setAccess] = useState<boolean | null | undefined>(undefined)
  useEffect(() => {
    void window.isweep.look().then(setLook)
    const check = () => void window.isweep.fullDiskAccess().then(setAccess, () => setAccess(null))
    check()
    // The switch is flipped in System Settings; look again when the window comes back.
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])
  const choose = (next: Look) => {
    setLook(next)
    void window.isweep.setLook(next)
  }
  return (
    <div className="setw">
      <header>
        <h1>iSweep 设置</h1>
      </header>
      <main className="list">
        <div className="row">
          <Tile icon="look" />
          <span className="tx"><b id="look">外观</b></span>
          {/* All three are in sight, so choosing is one click. */}
          <span className="pick" role="radiogroup" aria-labelledby="look">
            {LOOKS.map(([id, name]) => (
              <label key={id}>
                <input type="radio" name="look" value={id} checked={look === id} onChange={() => choose(id)} />
                {name}
              </label>
            ))}
          </span>
        </div>
        <div className="row">
          <Tile icon="lock" />
          <span className="tx">
            <b>完全磁盘访问权限</b>
            <small>{access === undefined ? '正在检查…' : access === null ? '无法确认是否打开' : access ? '已打开' : '未打开，无法查看废纸篓'}</small>
          </span>
          {access === false ? (
            // The card that walks through it belongs to the main window, so this window steps aside.
            <button type="button" className="btn pri sm" onClick={() => void authorize().then(() => window.close())}>授权…</button>
          ) : (
            <button type="button" className="btn sm" onClick={() => void window.isweep.openAccessSettings()}>系统设置…</button>
          )}
        </div>
        <div className="row">
          <Tile icon="shield" />
          <span className="tx">
            <b>不联网，不收集数据</b>
            <small>iSweep {window.isweep.version}，预览版，没有自动更新</small>
          </span>
        </div>
      </main>
    </div>
  )
}
