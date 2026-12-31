import { useRef, useState } from 'react'
import type { Change, Entry } from '../shared/types'
import { dayText, reason, size, sizeText } from './format'
import { handOver } from './focus'
import { Frame } from './Frame'
import { CLEAN_META, ICON } from './meta'
import { Amount, Call, Row, State } from './Rows'
import type { Picture, Standing } from './sky'

export type Log = { step: 'loading' } | { step: 'done'; entries: Entry[] } | { step: 'failed'; message: string }

const timeOf = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const freedBy = (e: Entry) => (e.kind === 'clean' ? e.outcomes.reduce((n, o) => n + o.freed, 0) : 0)

interface Props {
  log: Log
  /** A clean is under way: nothing can be put back until it is over. */
  cleaning: boolean
  reload: () => Promise<void>
  restore: (id: string) => Promise<Change>
  openSpace: () => void
}

/** 记录: everything iSweep changed, newest first, under the day it happened. What can be put back has a button. */
export function LogPage({ log, cleaning, reload, restore, openSpace }: Props) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Change | null>(null)
  /** A restore is under way: a second press is not a second restore. */
  const running = useRef(false)
  const none: Standing = { icon: 'logs', text: '记录', cap: '累计腾出', fig: null, line: log.step === 'loading' ? '正在读取' : '读取失败' }
  if (log.step === 'loading')
    return (
      <Frame view="loading" title="操作记录" now={none} picture={{ alt: 0.4, fog: true }}>
        <State line="正在读取记录…" />
      </Frame>
    )
  if (log.step === 'failed')
    return (
      <Frame view="failed" title="操作记录" now={none} picture={{ alt: 0.4, fog: true }}>
        <State icon="warn" role="alert" title="记录读取失败" line={<>{log.message}记录恢复前，无法清理或关闭后台项。</>} action={<button type="button" className="btn" onClick={() => void reload()}>重试</button>} />
      </Frame>
    )

  const run = async (id: string) => {
    if (running.current || cleaning) return
    running.current = true
    setBusy(true)
    setResult(null)
    try {
      setResult(await restore(id))
    } catch (e) {
      setResult({ name: '', ok: false, message: reason(e).slice(0, -1) })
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
  // This month, or everything when there has been nothing this month.
  const cleans = sorted.filter((e) => freedBy(e) > 0)
  const first = new Date()
  first.setDate(1)
  first.setHours(0, 0, 0, 0)
  const recent = cleans.filter((e) => e.at >= first.getTime())
  const counted = recent.length ? recent : cleans
  const now: Standing = {
    icon: 'logs',
    text: '记录',
    cap: recent.length ? '本月腾出' : '累计腾出',
    fig: { bytes: counted.reduce((n, e) => n + freedBy(e), 0) },
    line: counted.length ? `清理 ${counted.length} 次` : '还没有清理过',
  }
  const picture: Picture = cleans.length ? { alt: 0.4, trail: cleans.slice(0, 3).reverse().map((e) => sizeText(freedBy(e))) } : { alt: 0.4 }

  if (!sorted.length)
    return (
      <Frame view="empty" title="操作记录" line="清理和关闭操作会显示在这里。" now={now} picture={picture} foot={<button type="button" className="btn pri big" onClick={openSpace}>去清理</button>}>
        {cleaning && <Call icon="lock">正在清理，完成后会显示在这里。</Call>}
        <State icon="logs" line="暂无记录" />
      </Frame>
    )
  return (
    <Frame view="list" title="操作记录" line="关闭的后台项可以恢复，删除的文件无法恢复。" now={now} picture={picture}>
      {cleaning && <Call icon="lock">正在清理，完成后才能恢复。</Call>}
      {result?.ok && (
        <Call plain icon="ok">
          <b>{result.name || '这一项'} 已恢复。</b>
          {result.message.includes('记录没能更新') ? '记录没有更新。' : ''}
        </Call>
      )}
      {result && !result.ok && (
        <Call role="alert" action={<button type="button" className="btn sm" onClick={(e) => (void handOver(e.currentTarget), setResult(null))}>好</button>}>
          <b>{result.name || '这一项'} 没有恢复。</b>
          {result.message}。
        </Call>
      )}
      {days.map(([day, entries]) => (
        <section key={day}>
          <h2 className="hd">{day}</h2>
          <div className="list">
            {entries.map((e) => (e.kind === 'close' ? <CloseEntry key={e.id} entry={e} busy={busy || cleaning} run={(id, button) => void handOver(button, run(id))} /> : <CleanEntry key={e.id} entry={e} />))}
          </div>
        </section>
      ))}
    </Frame>
  )
}

const no = (text: string) => <span className="sz no">{text}</span>

function CloseEntry({ entry: e, busy, run }: { entry: Extract<Entry, { kind: 'close' }>; busy: boolean; run: (id: string, button: HTMLElement) => void }) {
  const can = e.status === 'closed' || e.status === 'pending'
  const line = [e.label !== e.name && e.label, e.status === 'pending' && '结果未确认', e.status === 'failed' && '未生效'].filter(Boolean).join('，')
  return (
    <Row
      time={timeOf(e.at)}
      icon="off"
      title={`${e.status === 'failed' ? '关闭失败' : '已关闭'} ${e.name}`}
      line={line}
      hint={line}
      right={can ? <button type="button" className="btn sm" aria-disabled={busy || undefined} aria-label={`恢复 ${e.name}`} onClick={(ev) => !busy && run(e.id, ev.currentTarget)}>恢复</button> : no(e.status === 'restored' ? '已恢复' : '没有改动')}
    />
  )
}

function CleanEntry({ entry }: { entry: Extract<Entry, { kind: 'clean' }> }) {
  const { outcomes, unfinished } = entry
  const freed = freedBy(entry)
  const failed = outcomes.reduce((n, o) => n + o.failed, 0)
  /** A clean of one thing is shown as that thing. */
  const only = outcomes.length === 1 ? outcomes[0] : undefined
  const files = (unfinished ? entry.files : outcomes.flatMap((o) => o.files ?? [])) ?? []
  const moved = outcomes.some((o) => o.moved)
  // Start-up files are moved, not deleted; the rest is deleted.
  const deleted = outcomes.filter((o) => !o.moved && o.freed > 0)
  const what = deleted.map((o) => CLEAN_META[o.id]?.title ?? o.id).join('、')
  const title = unfinished ? '清理中断' : only?.id === 'trash' && freed > 0 ? '清空了废纸篓' : freed > 0 ? `清理了 ${deleted.length} 项` : moved ? '残留的启动项已移到废纸篓' : '没有删除任何内容'
  const detail = unfinished ? '删除量未知' : [only?.id !== 'trash' && what, failed > 0 && `${failed} 处没有删除`].filter(Boolean).join('。')
  const where = files.length > 0 ? `${unfinished ? '待移到废纸篓的启动项：' : '原位置：'}${files.join('、')}` : ''
  const line = [detail, where].filter(Boolean).join('。')
  return (
    <Row
      time={timeOf(entry.at)}
      icon={unfinished ? 'warn' : only ? ICON[only.id] : 'ok'}
      title={title}
      line={line}
      hint={line}
      // Deleted files are gone. Moved ones can be put back only until the Trash is emptied, which is not known here.
      right={unfinished ? <span className="tag o">请核对</span> : freed > 0 ? <Amount {...size(freed)} /> : moved ? no('清空前可放回') : null}
    />
  )
}
