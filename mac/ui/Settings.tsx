import { useEffect, useState } from 'react'
import type { Look } from '../shared/types'
import { authorize } from './access'
import { Group } from './Rows'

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
    <div className="frame">
      <header className="tb set">
        <h1 className="title">iSweep 设置</h1>
      </header>
      <main className="setbody">
        <Group title="通用">
          <label className="row set">
            <span className="tx"><b>外观</b></span>
            <select className="pop" value={look} onChange={(e) => choose(e.target.value as Look)}>
              {LOOKS.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
        </Group>
        <Group title="权限">
          <div className="row set">
            <span className="tx">
              <b>完全磁盘访问权限</b>
              <small>{access === undefined ? '正在检查…' : access === null ? '无法确认' : access ? '已经打开，可以读废纸篓' : '还没有打开，废纸篓这类位置读不到'}</small>
            </span>
            {access === false ? (
              // The card that walks through it belongs to the main window, so this window steps aside.
              <button type="button" className="gb pri sm" onClick={() => void authorize().then(() => window.close())}>授权…</button>
            ) : (
              <button type="button" className="gb plain sm" onClick={() => void window.isweep.openAccessSettings()}>打开系统设置…</button>
            )}
          </div>
        </Group>
        <Group title="关于">
          <div className="row set">
            <span className="tx"><b>版本</b></span>
            <span className="sz mut">{window.isweep.version}，预览版，没有自动更新</span>
          </div>
          <div className="row set">
            <span className="tx"><b>隐私</b></span>
            <span className="sz mut">不联网，不收集任何数据</span>
          </div>
          <div className="row set">
            <span className="tx"><b>改动</b></span>
            <span className="sz mut">删除前都先列出来问你；关掉的后台项可以恢复</span>
          </div>
        </Group>
      </main>
    </div>
  )
}
