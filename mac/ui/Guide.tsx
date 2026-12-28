import { useEffect, useState } from 'react'
import type { GuideInfo } from '../shared/types'
import { Icon } from './Icon'

/**
 * The small window that stays above System Settings while the user grants Full Disk Access.
 * It says why, lists the clicks in order, offers the app itself to drag, and notices when access arrives.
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

  if (!info) return null
  const name = info.name
  const tile = (
    <div
      className="dragme"
      draggable
      onDragStart={(e) => {
        e.preventDefault()
        window.isweep.dragApp()
      }}
    >
      {info.icon ? <img src={info.icon} alt="" draggable={false} /> : <span className="tile" aria-hidden>{name.slice(0, 1)}</span>}
      <span>
        <strong>{name}</strong>
        <span className="mut">按住拖过去</span>
      </span>
      <button type="button" className="link" onClick={() => void window.isweep.revealApp()}>在访达中显示</button>
    </div>
  )

  if (access === true)
    return (
      <div className="guidebox">
        <div className="sr" role="status">已经可以读取了</div>
        <div className="granted">
          <span className="bigcheck" aria-hidden><Icon name="check" size={30} /></span>
          <h1>已经可以读取了</h1>
          <p className="mut">{name} 现在能读到废纸篓这类受保护的位置。回到主窗口重新查看或重新分析，数字会更完整。</p>
        </div>
        <div className="guidefoot">
          <button type="button" className="primary wide" autoFocus onClick={() => void window.isweep.closeAccessGuide()}>完成</button>
        </div>
      </div>
    )

  return (
    <div className="guidebox">
      {/* The same place as the announcement in the other view, so a screen reader hears it change. */}
      <div className="sr" role="status" />
      <h1>让 {name} 读取受保护的位置</h1>
      <p className="mut">
        废纸篓这类位置受 macOS 保护，需要“完全磁盘访问权限”才能读到。{name} 只读取大小，删除前都会先问你。不授予也能用其他功能。
      </p>
      <div className="probe">
        <i className="spin" aria-hidden />
        <span>{access === false ? '废纸篓：现在读不到。授权后这里会自动变化。' : access === null ? '没能确认废纸篓能不能读到，会继续检查。' : '正在检查能不能读到废纸篓…'}</span>
      </div>
      <ol className="guide">
        <li>
          <strong>打开系统设置</strong>
          {info.plus ? <span className="mut">在“隐私与安全”里点“完全磁盘访问权限”。</span> : <span className="mut">会直接打开“完全磁盘访问权限”列表。</span>}
          <button type="button" className="primary small" onClick={() => void window.isweep.openAccessSettings()}>打开系统设置</button>
        </li>
        <li>
          <strong>{info.plus ? `点“+”，选 ${name}` : `把 ${name} 加进列表`}</strong>
          <span className="mut">
            {info.plus ? `在弹出的选择窗口里找到 ${name}；也可以把下面这个图标直接拖进那个窗口。` : `把下面这个图标拖进列表；或者点“+”选 ${name}，再打开它旁边的开关。`}
          </span>
          {tile}
        </li>
        <li>
          <strong>按系统的提示确认</strong>
          <span className="mut">
            {info.plus ? '依次选“绕过系统保护”和“打开完全磁盘访问”，再输入密码。这是 macOS 自己的确认，文字比较吓人，属于正常步骤。' : '需要时输入密码。'}
          </span>
        </li>
        <li>
          <strong>重新打开 {name}</strong>
          <span className="mut">系统提示“现在退出”时照做，再打开 {name}。授权后上面仍显示读不到的话，点这个按钮。</span>
          <button type="button" className="quiet" onClick={() => void window.isweep.relaunch().then((done) => setHeld(!done))}>重新打开 {name}</button>
          {held && <span role="alert">{name} 正在清理或改动后台项，没有重新打开。等它做完再点。</span>}
        </li>
      </ol>
      <p className="mut fine">这个版本还没有开发者签名，每次更新 {name} 后需要重新授权一次。</p>
    </div>
  )
}
