import { useState } from 'react'
import type { Category, CategoryId, Disk, SpaceResult } from '../shared/types'
import { size, sizeText } from './format'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

export type Scan =
  | { step: 'idle' }
  | { step: 'running'; done: CategoryId[] }
  | { step: 'done'; result: SpaceResult }
  | { step: 'failed'; message: string }

const ORDER: CategoryId[] = ['dev', 'apps', 'personal', 'cache', 'trash']
const META: Record<CategoryId, { title: string; about: string; tone: number }> = {
  dev: { title: '开发工具', about: '模拟器、依赖缓存、构建产物', tone: 1 },
  apps: { title: '应用', about: '软件本体', tone: 2 },
  personal: { title: '个人文件', about: '下载、文稿、桌面、照片、影音', tone: 3 },
  cache: { title: '缓存和日志', about: '软件运行时留下的临时内容', tone: 4 },
  trash: { title: '废纸篓', about: '还没清空的文件', tone: 5 },
}

interface Props {
  disk: Disk | null
  scan: Scan
  /** Bytes the clean page could remove from a category; a missing entry means not known. */
  cleanable: Partial<Record<CategoryId, number>>
  analyze: () => void
  openAccess: () => void
  openClean: () => void
}

export function SpacePage({ disk, scan, cleanable, analyze, openAccess, openClean }: Props) {
  if (scan.step === 'done') return <Result result={scan.result} cleanable={cleanable} analyze={analyze} openAccess={openAccess} openClean={openClean} />
  const running = scan.step === 'running'
  return (
    <div className="welcome">
      {disk && (
        <>
          <div className="mut" style={{ fontSize: 17 }}>这台 Mac 的硬盘，共 {sizeText(disk.total)}</div>
          <h1>
            还剩 <span style={{ color: 'var(--accent)' }}>{sizeText(disk.free)}</span>
          </h1>
          <div className="mut" style={{ fontSize: 22 }}>另外 {sizeText(disk.total - disk.free)} 被什么占着？分析一下就知道。</div>
          <div className="meter" role="img" aria-label={`已使用 ${sizeText(disk.total - disk.free)}，可用 ${sizeText(disk.free)}`}>
            <i className="used" style={{ flex: disk.total - disk.free }} />
            <i style={{ flex: disk.free }} />
          </div>
          <div className="mut ends" aria-hidden>
            <span>已使用</span>
            <span>可用</span>
          </div>
        </>
      )}
      {running ? (
        <div className="steps" role="status">
          {ORDER.map((id, i) => (
            <div key={id}>
              <span>{META[id].title}</span>
              <span className="mut">{scan.done.includes(id) ? '完成' : i === scan.done.length ? '正在读取…' : '等待'}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="start">
          <button type="button" className="primary big" onClick={analyze}>分析空间</button>
          <div className="mut">
            只读取大小，不改动任何文件。
            <br />
            过程中 macOS 可能会问是否允许读取桌面、文稿和下载。
          </div>
        </div>
      )}
      {scan.step === 'failed' && <p role="alert">分析没有完成：{scan.message}</p>}
    </div>
  )
}

function Result({ result, cleanable, analyze, openAccess, openClean }: Omit<Props, 'disk' | 'scan'> & { result: SpaceResult }) {
  const [explain, setExplain] = useState(false)
  const by = new Map(result.categories.map((c) => [c.id, c]))
  const refused = result.categories.some((c) => c.state === 'denied' || c.state === 'partial')
  const slow = result.categories.some((c) => c.state === 'timeout')
  const used = result.total - result.free
  const segments = [
    ...ORDER.map((id) => ({ label: META[id].title, bytes: by.get(id)?.bytes ?? 0, color: `var(--c${META[id].tone})` })),
    { label: '其他和未读取', bytes: result.other, color: 'var(--other)' },
    { label: '可用', bytes: result.free, color: 'var(--free)' },
  ].filter((s) => s.bytes > 0)
  return (
    <>
      <div className="head">
        <div>
          <h1>{sizeText(used)} 用在了这里</h1>
          <div className="mut lead">硬盘共 {sizeText(result.total)}，还剩 {sizeText(result.free)}。</div>
        </div>
        <button type="button" className="quiet" onClick={analyze}>重新分析</button>
      </div>
      <div className="stripe" aria-hidden>
        {segments.map((s) => (
          <i key={s.label} style={{ flex: `${s.bytes} 1 0`, background: s.color }} />
        ))}
      </div>
      <div className="legend">
        {segments.map((s) => (
          <span key={s.label}>
            <i style={{ background: s.color }} />
            {s.label} <strong className="num">{sizeText(s.bytes)}</strong>
          </span>
        ))}
        {result.other > 0 && <button type="button" className="link" onClick={() => setExplain(true)}>“其他”是什么？</button>}
      </div>
      {refused && (
        <div className="notice">
          <div>
            <strong>有些位置没有权限读取</strong>
            <div className="mut">授予“完全磁盘访问权限”后重新分析，数字会更完整。不授予也能继续使用。</div>
          </div>
          <button type="button" className="quiet" onClick={openAccess}>打开系统设置</button>
        </div>
      )}
      {slow && (
        <div className="notice">
          <div>
            <strong>有些位置文件太多，没有读完</strong>
            <div className="mut">标了“未读完”的数字比实际小。</div>
          </div>
        </div>
      )}
      {result.overlap && (
        <div className="notice">
          <div className="mut">有些文件是共享同一份存储的副本，各类相加会大于实际占用。</div>
        </div>
      )}
      <div className="bento">
        {ORDER.map((id) => (
          <Card key={id} id={id} category={by.get(id)} cleanable={cleanable[id]} openClean={openClean} />
        ))}
      </div>
      {explain && (
        <Sheet title="“其他和未读取”是什么？" onClose={() => setExplain(false)} backdropCloses actions={<button type="button" className="primary wide" autoFocus onClick={() => setExplain(false)}>知道了</button>}>
          <p>不属于那五类的内容：macOS 系统本身、各软件自己保存的数据（比如邮件、聊天记录和软件的资料库）、主目录里的其他文件夹，以及其他用户的文件。</p>
          <p className="mut">iSweep 不读取聊天软件的数据，也不进入软件的私有数据文件夹，所以这一块不再细分，也不会清理。</p>
          <p className="mut">访达里显示的可用空间可能更大，它把 macOS 能自动腾出的部分也算进去了。</p>
        </Sheet>
      )}
    </>
  )
}

function Card({ id, category, cleanable, openClean }: { id: CategoryId; category?: Category; cleanable?: number; openClean: () => void }) {
  const { title, about, tone } = META[id]
  const state = category?.state ?? 'absent'
  const shown = size(category?.bytes ?? 0)
  const parts = (category?.parts ?? []).filter((p) => p.bytes > 0 || p.state !== 'ok').slice(0, id === 'dev' ? 4 : 3)
  const canClean = (id === 'dev' || id === 'cache' || id === 'trash') && (category?.bytes ?? 0) > 0
  return (
    <section className={id === 'dev' ? 'card tall' : 'card'} style={{ background: `var(--t${tone})`, ['--dot' as string]: `var(--c${tone})` }}>
      <h2 style={{ color: `var(--i${tone})` }}>
        <Icon name={id} size={21} />
        <span>{title}</span>
        {/* The size on the button is what cleaning can remove, which is often far less than the card. */}
        {canClean && cleanable !== 0 && (
          <button type="button" className="go" onClick={openClean}>{cleanable ? `可清理 ${sizeText(cleanable)}` : '去清理'}</button>
        )}
      </h2>
      {state === 'denied' ? (
        <div className="none">没有权限</div>
      ) : state === 'absent' ? (
        <div className="none">没有发现</div>
      ) : (
        <div className="num big" style={{ color: `var(--i${tone})` }}>
          {shown.value}
          <small> {shown.unit}</small>
        </div>
      )}
      <div className="mut about">
        {about}
        {state === 'partial' && ' · 部分没有权限'}
        {state === 'timeout' && ' · 未读完'}
        {canClean && cleanable === 0 && ' · 没有能清理的'}
      </div>
      {parts.length > 0 && id !== 'trash' && (
        <div className="parts">
          {parts.map((p) => (
            <div key={p.name}>
              <span title={p.name}>{p.name}</span>
              <strong className="num">{p.state === 'denied' ? '没有权限' : sizeText(p.bytes)}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
