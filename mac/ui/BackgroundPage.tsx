import { useState } from 'react'
import type { BackgroundItem, BackgroundList, RunState } from '../shared/types'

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

export function BackgroundPage({ load, reload }: { load: Load; reload: () => void }) {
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
  return (
    <>
      <div className="head">
        <div>
          <h1>{items.length} 个项目在后台</h1>
          <div className="mut lead">这一版只查看，不做任何改动。关闭和恢复在下一版。</div>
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
            <Section title="可以关闭" hint="你自己账户下、认得出来源的" items={closable} none="没有这一类" />
            <Section title="需要你看一眼" hint="认不出的，或程序已经不在的" items={look} none="没有这一类" />
          </div>
          <div className="side">
            <Section title="保持原样" hint="不建议或不能在这里关" items={keep} none="没有这一类" />
          </div>
        </div>
      )}
    </>
  )
}

function Section({ title, hint, items, none }: { title: string; hint: string; items: BackgroundItem[]; none: string }) {
  return (
    <>
      <div className="section">
        <strong>{title}</strong>
        <span className="mut">{items.length}　{hint}</span>
      </div>
      {items.length === 0 ? <div className="row mut">{none}</div> : items.map((item) => <Row key={item.id} item={item} />)}
    </>
  )
}

function Row({ item }: { item: BackgroundItem }) {
  const [open, setOpen] = useState(false)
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
            {STATE[item.state]}
          </span>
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
