import { useState } from 'react'
import type { BackgroundItem, BackgroundList, Change, Group } from '../shared/types'
import { groupItems, rowNote, rowStatus, STATE, type AppGroup } from './group'
import { Rows, Sheet } from './Sheet'

export type Load = { step: 'loading' } | { step: 'done'; list: BackgroundList } | { step: 'failed'; message: string }

interface Props {
  load: Load
  reload: () => void
  /** Ids waiting to be closed. */
  queued: string[]
  setQueued: (ids: string[]) => void
  close: (ids: string[]) => Promise<Change[]>
  openRecords: () => void
  openClean: () => void
}

export function BackgroundPage({ load, reload, queued, setQueued, close, openRecords, openClean }: Props) {
  const [stage, setStage] = useState<{ step: 'ask' } | { step: 'working' } | { step: 'result'; changes: Change[]; error?: string } | null>(null)
  if (load.step === 'loading') return <div className="empty" role="status">正在读取后台项…</div>
  if (load.step === 'failed')
    return (
      <div className="empty" role="alert">
        <strong>没有读到后台项</strong>
        <span className="mut">这不代表没有。{load.message}</span>
        <button type="button" className="quiet" onClick={reload}>重试</button>
      </div>
    )

  const { items, unreadable } = load.list
  const rows = groupItems(items)
  const section = (g: Group) => rows.filter((r) => r.group === g)
  const waiting = items.filter((i) => i.canClose && queued.includes(i.id))
  // Items iSweep has no description for: closing one of these deserves a second look.
  const unknown = waiting.filter((i) => i.group === 'look')
  const running = items.filter((i) => i.state === 'running').length
  /** Turns every closable part of one program off, or back on. */
  const flip = (ids: string[]) => setQueued(ids.every((id) => queued.includes(id)) ? queued.filter((q) => !ids.includes(q)) : [...new Set([...queued, ...ids])])

  const apply = async () => {
    setStage({ step: 'working' })
    try {
      setStage({ step: 'result', changes: await close(waiting.map((i) => i.id)) })
    } catch (e) {
      setStage({ step: 'result', changes: [], error: e instanceof Error ? e.message : String(e) })
    }
    setQueued([])
  }
  const finish = () => {
    setStage(null)
    reload()
  }
  /** Parts of the same program that this change leaves alone, by program name. */
  const untouched = [...new Set(waiting.map((i) => i.name))]
    .map((name) => ({ name, parts: items.filter((i) => i.name === name && !waiting.includes(i) && i.state !== 'disabled') }))
    .filter((p) => p.parts.length > 0)
  const shared = { queued, flip, openClean, all: items }
  return (
    <>
      <div className="head">
        <div>
          <h1>{items.length} 个后台项{running > 0 && `，${running} 个正在运行`}</h1>
          <div className="mut lead">开关关掉后，它会停止，也不再自动启动；在“记录”里能恢复。</div>
        </div>
        <button type="button" className="quiet" onClick={reload}>重新读取</button>
      </div>
      {unreadable.length > 0 && (
        <div className="notice" role="alert">
          <div>
            <strong>有 {unreadable.length} 个位置没读到，列表可能不全</strong>
            <div className="mut" style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{unreadable.join('、')}</div>
          </div>
        </div>
      )}
      {items.length === 0 ? (
        <div className="empty">没有发现第三方后台项</div>
      ) : (
        <div className="columns">
          <div className="wide">
            <Section title="可以关闭" hint="你自己账户下、认得出来源的" rows={section('closable')} {...shared} />
            <Section title="需要你看一眼" hint="认不出的，或程序已经不在的" rows={section('look')} {...shared} />
          </div>
          <div className="side">
            <Section title="保持原样" hint="不建议关，或要用管理员权限、在系统设置里改" rows={section('keep')} {...shared} />
          </div>
        </div>
      )}
      {waiting.length > 0 && (
        <div className="pending">
          <div>
            <strong>将关闭 {waiting.length} 项</strong>
            <span>{[...new Set(waiting.map((i) => i.name))].join('、')}</span>
          </div>
          <button type="button" className="quiet" onClick={() => setQueued([])}>清除</button>
          <button type="button" className="primary small" onClick={() => setStage({ step: 'ask' })}>应用更改</button>
        </div>
      )}
      {stage?.step === 'ask' && (
        <Sheet
          title={`关闭这 ${waiting.length} 项？`}
          onClose={() => setStage(null)}
          actions={
            <>
              <button type="button" className="quiet wide" autoFocus onClick={() => setStage(null)}>取消</button>
              <button type="button" className="primary wide" onClick={() => void apply()}>关闭</button>
            </>
          }
        >
          <Rows rows={waiting.map((i) => ({ name: i.name, detail: i.name === i.label ? i.what : `${i.what} · ${i.label}`, value: STATE[i.state] }))} />
          {untouched.map((p) => (
            <p key={p.name} className="mut">
              {p.name} 还有 {p.parts.length} 个组件不在这次关闭的范围里{p.parts.some((i) => i.state === 'running') ? '，它们会继续运行' : ''}。
            </p>
          ))}
          {unknown.length > 0 && (
            <p className="bad" role="alert">
              iSweep 认不出其中 {unknown.length} 项：{unknown.map((i) => i.name).join('、')}。如果是你自己或公司装的工具，关掉后它会停止工作。
            </p>
          )}
          <p className="mut">{waiting.length > 1 ? '它们' : '它'}会停止运行，也不再自动启动。先记下原来的状态，之后可以在“记录”里恢复。</p>
        </Sheet>
      )}
      {stage?.step === 'working' && <Sheet title="正在处理…"><p className="mut">记下原来的状态、关闭、再读一次核对。</p></Sheet>}
      {stage?.step === 'result' && (
        <Sheet
          title={stage.error ? '没有完成' : `${stage.changes.filter((c) => c.ok).length} 项已关闭${stage.changes.some((c) => !c.ok) ? `，${stage.changes.filter((c) => !c.ok).length} 项没有` : ''}`}
          onClose={finish}
          actions={
            <>
              <button type="button" className="quiet wide" onClick={() => { finish(); openRecords() }}>查看记录</button>
              <button type="button" className="primary wide" autoFocus onClick={finish}>完成</button>
            </>
          }
        >
          {stage.error ? <p className="bad">{stage.error}</p> : <Rows rows={stage.changes.map((c) => ({ name: c.name, detail: [c.label !== c.name && c.label, c.message].filter(Boolean).join(' · '), value: c.ok ? '已关闭' : '没有关闭', bad: !c.ok }))} />}
        </Sheet>
      )}
    </>
  )
}

interface Shared {
  queued: string[]
  flip: (ids: string[]) => void
  openClean: () => void
  /** Every item on the page, to tell a row about its program's parts in other sections. */
  all: BackgroundItem[]
}

function Section({ title, hint, rows, ...shared }: { title: string; hint: string; rows: AppGroup[] } & Shared) {
  return (
    <>
      <div className="section">
        <strong>{title}</strong>
        <span className="mut">{rows.reduce((n, r) => n + r.items.length, 0)}　{hint}</span>
      </div>
      {rows.length === 0 ? <div className="row mut">没有这一类</div> : rows.map((row) => <Row key={row.key} row={row} {...shared} />)}
    </>
  )
}

const openLoginItems = () => void window.isweep.openSettings('loginItems')

/** One program: its parts are listed under 详情. */
function Row({ row, queued, flip, openClean, all }: { row: AppGroup } & Shared) {
  const [open, setOpen] = useState(false)
  const { items } = row
  const [first] = items
  const many = items.length > 1
  const closable = items.filter((i) => i.canClose).map((i) => i.id)
  const closing = closable.length > 0 && closable.every((id) => queued.includes(id))
  const embedded = items.every((i) => i.scope === 'embedded')
  const orphan = items.some((i) => i.orphan)
  // Only start-up files in the user's own folder can be moved from the clean page.
  const movable = items.some((i) => i.orphan && i.scope === 'user')
  const elsewhere = all.filter((i) => i.name === row.name && !items.includes(i)).length
  const what = many ? `${items.length} 个组件` : first.what
  let note = rowNote(items)
  // The note says what the program is; when iSweep does not know, show what it actually runs.
  if (row.group === 'look' && !orphan && !many && first.program) note += `。它运行的是 ${first.program}`
  if (orphan && !movable) note += '。它在系统文件夹里，iSweep 不动它；可以在“详情”里找到文件，自己移走'
  if (closable.length > 0 && elsewhere > 0) note += `。这个开关管不到它的另外 ${elsewhere} 个组件`
  const status = rowStatus(items, queued)
  return (
    <div className="row">
      <div className="line">
        <span className="tile" aria-hidden>{row.name.replace(/^(com|org|io|net|ai|local|so)\./, '').slice(0, 1).toUpperCase()}</span>
        <div className="who">
          <div className="title" title={`${row.name} ${what}`}>
            {row.name} <span className="mut">{what}</span>
          </div>
          <div className="mut note" title={note}>{note}</div>
        </div>
        {movable ? (
          <button type="button" className="quiet" onClick={openClean}>去清理页移走</button>
        ) : embedded ? (
          <button type="button" className="quiet" onClick={openLoginItems}>系统设置</button>
        ) : (
          <span className={status.running ? 'status on' : 'status'}>
            <i aria-hidden />
            {status.text}
          </span>
        )}
        {closable.length > 0 && (
          <button type="button" role="switch" aria-checked={!closing} aria-label={`允许 ${row.name} 在后台运行`} className="switch" onClick={() => flip(closable)}>
            <i />
          </button>
        )}
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '详情'}</button>
      </div>
      {open && (
        <div className="detail">
          {items.map((item) => (
            <Part key={item.id} item={item} many={many} off={queued.includes(item.id)} flip={flip} />
          ))}
        </div>
      )}
    </div>
  )
}

function Part({ item, many, off, flip }: { item: BackgroundItem; many: boolean; off: boolean; flip: (ids: string[]) => void }) {
  return (
    <div className="part">
      {many && (
        <strong>
          <span>
            {item.what} · {off ? '将关闭' : item.scope === 'embedded' ? '在系统设置里开关' : STATE[item.state]}
          </span>
          {/* A row can stand for several parts; each one that can be closed has its own switch here. */}
          {item.canClose && (
            <button type="button" role="switch" aria-checked={!off} aria-label={`允许 ${item.label} 在后台运行`} className="switch small" onClick={() => flip([item.id])}>
              <i />
            </button>
          )}
        </strong>
      )}
      <span>标识：{item.label}</span>
      {item.program && <span>运行：{item.program}</span>}
      <span>位置：{item.file}</span>
      <span>
        <button type="button" className="link" onClick={() => void window.isweep.reveal(item.id)}>在访达中显示</button>
        {many && item.scope === 'embedded' && <button type="button" className="link" onClick={openLoginItems}>打开系统设置</button>}
      </span>
    </div>
  )
}
