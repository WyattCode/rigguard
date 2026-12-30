import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BackgroundItem, BackgroundList, Change, Entry, Group as Kind } from '../shared/types'
import { handOver, once } from './focus'
import { Frame } from './Frame'
import { groupItems, rowLine, rowNote, rowStatus, STATE, type AppGroup } from './group'
import { Icon } from './Icon'
import { Call, State } from './Rows'
import { Sheet } from './Sheet'

export type Load = { step: 'loading' } | { step: 'done'; list: BackgroundList } | { step: 'failed'; message: string }

interface Props {
  load: Load
  /** Resolves when the new list is on screen. */
  reload: () => Promise<void>
  close: (ids: string[]) => Promise<Change[]>
  /** What iSweep has closed before: a switch that is off is turned on again from its entry. */
  entries: Entry[]
  restore: (entryId: string) => Promise<Change>
  openRecords: () => void
  openClean: () => void
}

/** What the last change came to. It is said above the list, not in a sheet to dismiss. */
interface Outcome {
  did: 'close' | 'restore'
  changes: Change[]
  error?: string
}

// What most needs a look comes first.
const RANK: Record<Kind, number> = { look: 0, closable: 1, keep: 2 }

/** The ring of the page, small: one part for each program, in colour while it is on. */
function Share({ on, of }: { on: number; of: number }) {
  const turn = of > 0 ? 360 / of : 360
  const gap = of > 1 && of <= 24 ? Math.min(10, turn * 0.3) : 0
  const parts = of > 24 ? [on, of - on].map((n, i) => ({ start: i ? (on / of) * 360 : 0, length: (n / of) * 360, lit: !i })) : Array.from({ length: of }, (_, i) => ({ start: i * turn + gap / 2, length: turn - gap, lit: i < on }))
  return (
    <svg className="share" viewBox="0 0 48 48" aria-hidden>
      <circle cx="24" cy="24" r="19" fill="none" stroke="var(--track)" strokeWidth="6" />
      <g transform="rotate(-90 24 24)">
        {parts.map((p, i) => p.length > 0 && <circle key={i} className={p.lit ? 'lit' : undefined} cx="24" cy="24" r="19" fill="none" stroke="var(--acc)" strokeWidth="6" pathLength={360} strokeDasharray={`${p.length.toFixed(1)} 360`} strokeDashoffset={(-p.start).toFixed(1)} />)}
      </g>
    </svg>
  )
}

/** 后台项: what starts by itself and runs in the background, one line per program. A switch acts at once and can be undone. */
export function BackgroundPage({ load, reload, close, entries, restore, openRecords, openClean }: Props) {
  /** Unrecognised items waiting for a yes: closing one of these deserves a second look. */
  const [asking, setAsking] = useState<BackgroundItem[] | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  /** What is being changed right now, and whether to on. The switch slides there at once, waits, and slides back if it did not work. */
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  /** A change is being made. A second press is not a second change, and not a second record. */
  const applying = useRef(false)

  if (load.step === 'loading')
    return (
      <Frame title="后台项" single>
        <div className="scol" role="status" aria-label="正在读取后台项" aria-busy>
          <div className="shead">
            <Share on={0} of={1} />
            <div className="head">
              <h2>正在读取…</h2>
            </div>
          </div>
          <div className="list">
            {[120, 90, 140, 100, 110].map((width) => (
              <div key={width} className="row">
                <span className="tile" />
                <span className="tx"><i className="skel" style={{ width }} /></span>
                <span />
                <span className="chev" />
              </div>
            ))}
          </div>
        </div>
      </Frame>
    )
  if (load.step === 'failed')
    return (
      <Frame title="后台项" single tools={<button type="button" className="gb pri" onClick={reload}>重试</button>}>
        <div className="scol">
          <State icon="warn" role="alert" title="没有读到后台项" line={<>这不代表没有。{load.message}</>} />
        </div>
      </Frame>
    )

  const { items, unreadable } = load.list
  const rows = groupItems(items).sort((a, b) => RANK[a.group] - RANK[b.group])
  const on = rows.filter((r) => r.items.some((i) => i.state !== 'disabled')).length
  /** The entry an item was closed with, while it can still be put back. */
  const entryOf = (item: BackgroundItem) => (item.state === 'disabled' ? entries.find((e) => e.kind === 'close' && e.file === item.file && (e.status === 'closed' || e.status === 'pending')) : undefined)

  const run = async (did: Outcome['did'], ids: string[], work: () => Promise<Change[]>) => {
    if (applying.current) return
    applying.current = true
    setBusy((b) => ({ ...b, ...Object.fromEntries(ids.map((id) => [id, did === 'restore'])) }))
    setOutcome(null)
    try {
      setOutcome({ did, changes: await work() })
    } catch (e) {
      setOutcome({ did, changes: [], error: e instanceof Error ? e.message : String(e) })
    }
    applying.current = false
    // Another program can be switched already. These wait for the new list: until then their switches
    // show what was, and a press would be taken for the opposite of what is meant.
    await reload()
    setBusy((b) => Object.fromEntries(Object.entries(b).filter(([id]) => !ids.includes(id))))
  }
  const shut = (list: BackgroundItem[]) => void run('close', list.map((i) => i.id), () => close(list.map((i) => i.id)))
  /** Turns parts of one program off, or back on. Off happens at once unless iSweep does not know what it is closing. */
  const flip = (list: BackgroundItem[], off: boolean) => {
    if (!off) {
      const back = list.map((i) => ({ item: i, entry: entryOf(i) })).filter((b) => b.entry)
      return void run('restore', back.map((b) => b.item.id), async () => {
        const changes: Change[] = []
        for (const b of back) changes.push(await restore(b.entry!.id))
        return changes
      })
    }
    const closable = list.filter((i) => i.canClose)
    if (closable.some((i) => i.group === 'look')) setAsking(closable)
    else shut(closable)
  }

  const ok = outcome?.changes.filter((c) => c.ok) ?? []
  const refused = outcome?.changes.filter((c) => !c.ok) ?? []
  const names = (list: { name: string }[]) => [...new Set(list.map((c) => c.name))].join('、')
  const know = <button type="button" className="gb plain sm" onClick={(e) => (handOver(e.currentTarget), setOutcome(null))}>知道了</button>
  const shared = { busy, flip, entryOf, openClean }

  return (
    <Frame title="后台项" single tools={<button type="button" className="gb" data-first onClick={() => { setOutcome(null); void reload() }}>重新读取</button>}>
      <div className="scol">
        {items.length === 0 ? (
          <State icon="check" title="没有发现第三方后台项" line="现在没有别的软件在后台自动启动。" />
        ) : (
          <>
            <div className="shead">
              <Share on={on} of={rows.length} />
              <div className="head">
                <h2>{rows.length} 个软件有后台项，开着 {on} 个</h2>
                <p>关掉后不再随开机启动，软件照常能用，随时可以再打开。</p>
              </div>
            </div>
            {outcome?.error && (
              <Call tone="bad" role="alert" action={know}>
                <b>没有完成。</b>
                {outcome.error}
              </Call>
            )}
            {refused.length > 0 && (
              <Call tone="bad" role="alert" action={know}>
                <b>
                  {names(refused) || '这一项'} {ok.length > 0 && `有 ${refused.length} 个组件`}没有{outcome!.did === 'close' ? '关掉' : '恢复'}：
                </b>
                {[...new Set(refused.map((c) => c.message))].join('；')}。
                {ok.length > 0 && `另外 ${ok.length} 个已经${outcome!.did === 'close' ? '关闭' : '恢复'}。`}
              </Call>
            )}
            {outcome && !outcome.error && refused.length === 0 && ok.length > 0 && (
              <Call tone="ok" role="status" action={<button type="button" className="gb plain sm" onClick={openRecords}>查看记录</button>}>
                <b>{outcome.did === 'close' ? '已关闭' : '已恢复'} {names(ok)}。</b>
                {outcome.did === 'close' ? '不再自动启动，随时可以再打开。' : '它回到了关闭前的状态。'}
              </Call>
            )}
            {unreadable.length > 0 && (
              <Call role="alert">
                <b>有 {unreadable.length} 个位置没读到，列表可能不全：</b>
                <span className="paths">{unreadable.join('、')}</span>
              </Call>
            )}
            <div className="list">
              {rows.map((row) => (
                <AppRow key={row.key} row={row} {...shared} />
              ))}
            </div>
          </>
        )}
      </div>
      {asking && (
        <Sheet
          alert
          title={`关闭 ${names(asking)} 的后台项？`}
          note="iSweep 认不出它的来源。如果是你自己或公司装的工具，关掉后它会停止工作。随时可以在这里再打开。"
          onClose={() => setAsking(null)}
          actions={
            <>
              <button type="button" className="gb plain" autoFocus onClick={() => setAsking(null)}>取消</button>
              <button type="button" className="gb pri" onClick={() => { shut(asking); setAsking(null) }}>关闭</button>
            </>
          }
        />
      )}
    </Frame>
  )
}

interface Shared {
  busy: Record<string, boolean>
  flip: (items: BackgroundItem[], off: boolean) => void
  entryOf: (item: BackgroundItem) => Entry | undefined
  openClean: () => void
}

const openLoginItems = () => void window.isweep.openSettings('loginItems')

/** The program's own icon; its first letter until that arrives, or when there is none. */
function AppIcon({ row }: { row: AppGroup }) {
  const id = row.items.find((i) => i.app)?.id
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (id) void window.isweep.icon(id).then(setSrc)
  }, [id])
  if (src) return <img className="app" src={src} alt="" />
  return <span className="app" aria-hidden>{row.name.replace(/^(com|org|io|net|ai|local|so)\./, '').slice(0, 1).toUpperCase()}</span>
}

/** A technical detail of one part. The mark keeps the leading slash at the start, though the line is cut from the left. */
const Fact = ({ name, text }: { name: string; text: string }) => (
  <small className="fact" title={text}>
    <span>{name}</span>
    <span className="path">{'\u200e' + text}</span>
  </small>
)

/** `heading`: where a change under way is taking it. Only its looks: what is announced is what is true so far. */
const Switch = ({ on, heading, label, flip }: { on: boolean; heading?: boolean; label: string; flip: () => void }) => (
  <button type="button" role="switch" aria-checked={on} aria-busy={heading !== undefined || undefined} aria-label={label} className={(heading ?? on) ? 'sw on' : 'sw'} onKeyDown={once} onClick={() => heading === undefined && flip()} />
)

/** Rows under a row. They stay while they fold away, and are taken off the page after that. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [kept, setKept] = useState(open)
  useEffect(() => {
    if (open) return setKept(true)
    const timer = setTimeout(() => setKept(false), 320)
    return () => clearTimeout(timer)
  }, [open])
  if (!open && !kept) return null
  return (
    <div className={open ? 'fold open' : 'fold'} ref={(el) => void (el && (el.inert = !open))}>
      {children}
    </div>
  )
}

/** One program on one line; its parts are under the line, on request. */
function AppRow({ row, busy, flip, entryOf, openClean }: { row: AppGroup } & Shared) {
  const [open, setOpen] = useState(false)
  const { items } = row
  const closable = items.filter((i) => i.canClose)
  const back = items.filter((i) => entryOf(i))
  const embedded = items.every((i) => i.scope === 'embedded')
  const orphan = items.some((i) => i.orphan)
  // Only start-up files in the user's own folder can be moved from the clean page.
  const movable = items.some((i) => i.orphan && i.scope === 'user')
  let note = rowNote(items)
  if (orphan && !movable) note += '。它在系统文件夹里，iSweep 不动它；可以按下面的位置找到文件，自己移走'
  const heading = items.map((i) => busy[i.id]).find((to) => to !== undefined)
  const has = closable.length > 0 || back.length > 0
  const isOn = closable.length > 0
  return (
    <>
      <div className="row bg">
        <button type="button" className="open" aria-expanded={open} onClick={() => setOpen(!open)}>
          <AppIcon row={row} />
          <span className="tx">
            <b>{row.name}</b>
            {/* The tag at the end already says its source is unknown; the line says what it does. */}
            <small>{row.group === 'look' && !orphan ? (items.length > 1 ? `${items.length} 个组件` : items[0].what) : rowLine(row)}</small>
          </span>
        </button>
        <span className="end">
          {row.group === 'keep' && items.some((i) => i.keep) && <span className="tag">建议留着</span>}
          {row.group === 'look' && <span className="tag">认不出来源</span>}
          {movable ? (
            <button type="button" className="gb plain sm" onClick={openClean}>去清理</button>
          ) : embedded ? (
            <button type="button" className="gb plain sm" onClick={openLoginItems}>系统设置…</button>
          ) : has ? (
            <Switch on={isOn} heading={heading} label={`允许 ${row.name} 在后台运行`} flip={() => flip(isOn ? closable : back, isOn)} />
          ) : (
            <span className="sz mut">{rowStatus(items, []).text}</span>
          )}
        </span>
        {/* For the mouse only: the program itself is the button. */}
        <span className={open ? 'chev down' : 'chev'} aria-hidden onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={12} w={2.2} />
        </span>
      </div>
      {/* Opens and closes by its height. What is folded away takes neither the keyboard nor a screen reader. */}
      <Fold open={open}>
        <>
          <div className="row sub note">
            <span />
            {/* With a switch at the end of the line, this is where it says whether the program is running. */}
            <span className="tx"><small>{[(has || movable || embedded) && rowStatus(items, []).text, note.replace(/^它/, '') !== rowLine(row) && note].filter(Boolean).join(' · ') || rowStatus(items, []).text}</small></span>
          </div>
          {items.map((item) => {
            const can = item.canClose || !!entryOf(item)
            return (
              <div key={item.id} className="row sub">
                <span />
                <span className="tx">
                  <b>{item.what}</b>
                  <Fact name="标识" text={item.label} />
                  {item.program && <Fact name="运行" text={item.program} />}
                  <Fact name="位置" text={item.file} />
                </span>
                <span className="end">
                  <button type="button" className="lnk" onClick={() => void window.isweep.reveal(item.id)}>在访达中显示</button>
                  {/* A line can stand for several parts; each one that can be closed has its own switch here. */}
                  {items.length > 1 && can ? (
                    <Switch on={item.canClose} heading={busy[item.id]} label={`允许 ${item.label} 在后台运行`} flip={() => flip([item], item.canClose)} />
                  ) : (
                    items.length > 1 && <span className="sz mut">{item.scope === 'embedded' ? '在系统设置里开关' : STATE[item.state]}</span>
                  )}
                </span>
                <span className="chev" />
              </div>
            )
          })}
        </>
      </Fold>
    </>
  )
}
