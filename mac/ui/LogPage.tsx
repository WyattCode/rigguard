import { useRef, useState } from 'react'
import type { Change, Entry } from '../shared/types'
import { CLEAN_META } from './CleanPage'
import { dayText, size } from './format'
import { handOver } from './focus'
import { Frame } from './Frame'
import { Amount, Call, Group, State } from './Rows'

export type Log = { step: 'loading' } | { step: 'done'; entries: Entry[] } | { step: 'failed'; message: string }

const timeOf = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 记录: everything iSweep changed, newest first, under the day it happened. What can be put back has a button. */
export function LogPage({ log, reload, restore }: { log: Log; reload: () => Promise<void>; restore: (id: string) => Promise<Change> }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Change | null>(null)
  /** A restore is under way: a second press is not a second restore. */
  const running = useRef(false)
  if (log.step === 'loading')
    return (
      <Frame title="记录" single>
        <div className="scol">
          <div className="state" role="status">
            <i className="spin big" aria-hidden />
            <h2>正在读取记录…</h2>
          </div>
        </div>
      </Frame>
    )
  if (log.step === 'failed')
    return (
      <Frame title="记录" single tools={<button type="button" className="gb pri" onClick={() => void reload()}>重试</button>}>
        <div className="scol">
          <State icon="warn" role="alert" title="记录读不出来" line={<>在修好之前，iSweep 不会做新的改动。{log.message}</>} />
        </div>
      </Frame>
    )

  const run = async (id: string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setResult(null)
    try {
      setResult(await restore(id))
    } catch (e) {
      setResult({ name: '', ok: false, message: e instanceof Error ? e.message : String(e) })
    }
    setBusy(false)
    running.current = false
    await reload()
  }
  const sorted = [...log.entries].sort((a, b) => b.at - a.at)
  const days: [string, Entry[]][] = []
  for (const e of sorted) {
    const day = dayText(e.at)
    if (days.at(-1)?.[0] === day) days.at(-1)![1].push(e)
    else days.push([day, [e]])
  }

  return (
    <Frame title="记录" single>
      <div className="scol">
        {result?.ok && (
          <Call tone="ok" role="status">
            <b>已恢复 {result.name || '这一项'}。</b>
            {result.message.includes('记录没能更新') ? '它回到了关闭前的状态，但记录没能更新。' : '它回到了关闭前的状态。'}
          </Call>
        )}
        {result && !result.ok && (
          <Call tone="bad" role="alert" action={<button type="button" className="gb plain sm" onClick={(e) => (handOver(e.currentTarget), setResult(null))}>知道了</button>}>
            <b>{result.name || '这一项'} 没有恢复：</b>
            {result.message}。
          </Call>
        )}
        {sorted.length === 0 && <State icon="log" title="还没有改动过任何东西" line="清理和关闭后台项之后，这里会留下记录。关掉的后台项可以在这里恢复。" />}
        {days.map(([day, entries]) => (
          <Group key={day} title={day}>
            {entries.map((e) => (e.kind === 'close' ? <CloseEntry key={e.id} entry={e} busy={busy} run={(id, button) => void handOver(button, run(id))} /> : <CleanEntry key={e.id} entry={e} />))}
          </Group>
        ))}
      </div>
    </Frame>
  )
}

function CloseEntry({ entry: e, busy, run }: { entry: Extract<Entry, { kind: 'close' }>; busy: boolean; run: (id: string, button: HTMLElement) => void }) {
  const can = e.status === 'closed' || e.status === 'pending'
  const line = [e.label !== e.name && e.label, e.status === 'pending' && '结果没有确认', e.status === 'failed' && '当时没有生效'].filter(Boolean).join(' · ')
  return (
    <div className="row log">
      <span className="time">{timeOf(e.at)}</span>
      <span className="tx">
        <b>{e.status === 'failed' ? '没能关闭' : '关闭了'} {e.name} 的后台项</b>
        {line && <small>{line}</small>}
      </span>
      {can ? (
        <button type="button" className="gb plain sm" aria-disabled={busy || undefined} aria-label={`恢复 ${e.name}`} onClick={(ev) => run(e.id, ev.currentTarget)}>恢复</button>
      ) : (
        <span className="sz mut">{e.status === 'restored' ? '已恢复' : '没有改动'}</span>
      )}
    </div>
  )
}

function CleanEntry({ entry }: { entry: Extract<Entry, { kind: 'clean' }> }) {
  const { outcomes, unfinished } = entry
  const freed = outcomes.reduce((n, o) => n + o.freed, 0)
  const failed = outcomes.reduce((n, o) => n + o.failed, 0)
  const files = (unfinished ? entry.files : outcomes.flatMap((o) => o.files ?? [])) ?? []
  const moved = outcomes.some((o) => o.moved)
  // Start-up files are moved, not deleted; the rest is deleted.
  const deleted = outcomes.filter((o) => !o.moved && o.freed > 0)
  const what = deleted.map((o) => CLEAN_META[o.id]?.title ?? o.id).join('、')
  const title = unfinished ? '清理没有正常结束' : freed > 0 ? `清理了 ${deleted.length} 项` : moved ? '把残留的启动项移到了废纸篓' : '清理没有删掉任何内容'
  const detail = unfinished ? '删了多少不确定' : `${what}${failed > 0 ? `${what ? '。' : ''}有 ${failed} 处没处理成` : ''}`
  const where = files.length > 0 ? `${unfinished ? '当时打算移到废纸篓的启动项配置：' : '启动项配置原来在：'}${files.join('、')}` : ''
  const line = [detail, where].filter(Boolean).join(' · ')
  return (
    <div className="row log" title={line}>
      <span className="time">{timeOf(entry.at)}</span>
      <span className="tx">
        <b>{title}</b>
        {line && <small>{line}</small>}
      </span>
      {/* Deleted files are gone. Moved ones can be put back only until the Trash is emptied, which is not known here. */}
      {unfinished ? <span className="tag">请自己核对</span> : freed > 0 ? <Amount {...size(freed)} /> : <span className="sz mut">{moved ? '清空前可放回' : ''}</span>}
    </div>
  )
}
