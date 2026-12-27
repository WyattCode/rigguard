import { useState } from 'react'
import type { BackgroundItem, BackgroundList, Change, RunState } from '../shared/types'
import { Rows, Sheet } from './Sheet'

export type Load = { step: 'loading' } | { step: 'done'; list: BackgroundList } | { step: 'failed'; message: string }

const STATE: Record<RunState, string> = {
  running: '运行中',
  idle: '未运行',
  notLoaded: '未加载',
  disabled: '已停用',
  unknown: '状态未知',
}
const TONES = ['#2b8cff', '#e0520f', '#c98a00', '#c81e54', '#5c6372', '#0b7d63', '#4c41c4', '#1d6c82']
const tone = (text: string) => TONES[[...text].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length]

interface Props {
  load: Load
  reload: () => void
  /** Ids waiting to be closed. */
  queued: string[]
  setQueued: (ids: string[]) => void
  close: (ids: string[]) => Promise<Change[]>
  openRecords: () => void
}

export function BackgroundPage({ load, reload, queued, setQueued, close, openRecords }: Props) {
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
  const group = (g: BackgroundItem['group']) => items.filter((i) => i.group === g)
  const closable = group('closable')
  const look = group('look')
  const keep = group('keep')
  const waiting = items.filter((i) => i.canClose && queued.includes(i.id))
  const flip = (id: string) => setQueued(queued.includes(id) ? queued.filter((q) => q !== id) : [...queued, id])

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
  const toggles = { queued, flip }
  return (
    <>
      <div className="head">
        <div>
          <h1>{items.length} 个项目在后台</h1>
          <div className="mut lead">关掉用不上的，在“记录”里能恢复。</div>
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
            <Section title="可以关闭" hint="你自己账户下、认得出来源的" items={closable} none="没有这一类" {...toggles} />
            <Section title="需要你看一眼" hint="认不出的，或程序已经不在的" items={look} none="没有这一类" {...toggles} />
          </div>
          <div className="side">
            <Section title="保持原样" hint="不建议或不能在这里关" items={keep} none="没有这一类" {...toggles} />
          </div>
        </div>
      )}
      {waiting.length > 0 && (
        <div className="pending">
          <div>
            <strong>将关闭 {waiting.length} 项</strong>
            <span>{waiting.map((i) => i.name).join('、')}</span>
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
          <Rows rows={waiting.map((i) => ({ name: i.name, detail: i.what, value: STATE[i.state] }))} />
          <p className="mut">它们会停止运行，也不再自动启动。先记下原来的状态，之后可以在“记录”里恢复。</p>
        </Sheet>
      )}
      {stage?.step === 'working' && <Sheet title="正在处理…"><p className="mut">记下原来的状态、关闭、再读一次核对。</p></Sheet>}
      {stage?.step === 'result' && (
        <Sheet
          title={stage.error ? '没有执行' : `${stage.changes.filter((c) => c.ok).length} 项已关闭${stage.changes.some((c) => !c.ok) ? `，${stage.changes.filter((c) => !c.ok).length} 项没有` : ''}`}
          onClose={finish}
          actions={
            <>
              <button type="button" className="quiet wide" onClick={() => { finish(); openRecords() }}>查看记录</button>
              <button type="button" className="primary wide" autoFocus onClick={finish}>完成</button>
            </>
          }
        >
          {stage.error ? <p className="bad">{stage.error}</p> : <Rows rows={stage.changes.map((c) => ({ name: c.name, detail: c.message, value: c.ok ? '已关闭' : '没有关闭', bad: !c.ok }))} />}
        </Sheet>
      )}
    </>
  )
}

interface Toggles {
  queued: string[]
  flip: (id: string) => void
}

function Section({ title, hint, items, none, ...toggles }: { title: string; hint: string; items: BackgroundItem[]; none: string } & Toggles) {
  return (
    <>
      <div className="section">
        <strong>{title}</strong>
        <span className="mut">{items.length}　{hint}</span>
      </div>
      {items.length === 0 ? <div className="row mut">{none}</div> : items.map((item) => <Row key={item.id} item={item} {...toggles} />)}
    </>
  )
}

function Row({ item, queued, flip }: { item: BackgroundItem } & Toggles) {
  const [open, setOpen] = useState(false)
  const closing = queued.includes(item.id)
  return (
    <div className="row">
      <div className="line">
        <span className="tile" aria-hidden style={{ background: tone(item.name) }}>{item.name.replace(/^(com|org|io|net)\./, '').slice(0, 1).toUpperCase()}</span>
        <div className="who">
          <div className="title">
            {item.name} <span className="mut">{item.what}</span>
          </div>
          <div className="mut note">{item.note}</div>
        </div>
        {item.scope === 'embedded' ? (
          <button type="button" className="quiet" onClick={() => void window.isweep.openSettings('loginItems')}>系统设置</button>
        ) : (
          <span className={item.state === 'running' ? 'status on' : 'status'}>
            <i aria-hidden />
            {closing ? '将关闭' : STATE[item.state]}
          </span>
        )}
        {item.canClose && (
          <button type="button" role="switch" aria-checked={!closing} aria-label={`让 ${item.name} 在后台运行`} className="switch" onClick={() => flip(item.id)}>
            <i />
          </button>
        )}
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '详情'}</button>
      </div>
      {open && (
        <div className="detail">
          <span>标识：{item.label}</span>
          <span>位置：{item.file}</span>
          <button type="button" className="link" onClick={() => void window.isweep.reveal(item.id)}>在访达中显示</button>
        </div>
      )}
    </div>
  )
}
