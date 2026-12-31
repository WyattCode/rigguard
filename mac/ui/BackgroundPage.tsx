import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BackgroundItem, BackgroundList, Change, Entry, Group as Kind } from '../shared/types'
import { handOver, once } from './focus'
import { reason } from './format'
import { Frame, Tool } from './Frame'
import { groupItems, rowLine, rowMore, rowStatus, startsUp, STATE, type AppGroup } from './group'
import { still } from './glass'
import { Call, Link, Say, State, Tile, Words } from './Rows'
import { ROOM } from './Scene'
import { Sheet } from './Sheet'
import type { Flyer, Standing } from './sky'

export type Load = { step: 'loading' } | { step: 'done'; list: BackgroundList } | { step: 'failed'; message: string }

interface Props {
  load: Load
  /** A clean is under way: everything can be looked at, but nothing changed until it is over. */
  cleaning: boolean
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
  /** The items it was about. */
  ids: string[]
  changes: Change[]
  error?: string
}

// What most needs a look comes first.
const RANK: Record<Kind, number> = { look: 0, closable: 1, keep: 2 }

/** The icons of the programs that have one, as they arrive. Asked for once. */
const known = new Map<string, string>()
function useIcons(rows: AppGroup[]) {
  const [, drawn] = useState(0)
  const ids = rows.map((r) => r.items.find((i) => i.app)?.id).filter((id) => id !== undefined)
  useEffect(() => {
    let here = true
    for (const id of ids)
      if (!known.has(id))
        void window.isweep.icon(id).then(
          (src) => {
            known.set(id, src)
            if (here) drawn((n) => n + 1)
          },
          () => {},
        )
    return () => {
      here = false
    }
  }, [ids.join()])
  return (row: AppGroup) => known.get(row.items.find((i) => i.app)?.id ?? '') ?? ''
}

/** Its first letter stands for a program without an icon. */
const letter = (row: AppGroup) => row.name.replace(/^(com|org|io|net|ai|local|so)\./, '').slice(0, 1).toUpperCase()

/** 后台项: what starts by itself and runs in the background, one line per program. A switch acts at once and can be undone. */
export function BackgroundPage({ load, cleaning, reload, close, entries, restore, openRecords, openClean }: Props) {
  /** Unrecognised items waiting for a yes: closing one of these deserves a second look. */
  const [asking, setAsking] = useState<BackgroundItem[] | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  /** What is being changed right now, and whether to on. The switch slides there at once, waits, and slides back if it did not work. */
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  /** A change is being made. A second press is not a second change, and not a second record. */
  const applying = useRef(false)

  /** The programs whose parts are shown. */
  const [opened, setOpened] = useState<string[]>([])
  const turn = (key: string) => setOpened((o) => (o.includes(key) ? o.filter((k) => k !== key) : [...o, key]))
  const { items, unreadable } = load.step === 'done' ? load.list : { items: [], unreadable: [] }
  const rows = groupItems(items).sort((a, b) => RANK[a.group] - RANK[b.group])
  const iconOf = useIcons(rows)

  /** The list is being read again because that was asked for. The one that is up stays until then. */
  const [again, setAgain] = useState(false)
  const readAgain = () => {
    if (again) return
    setAgain(true)
    setOutcome(null)
    void reload().then(() => setAgain(false))
  }
  const frame = {
    title: '开机启动的软件',
    line: '关闭后不再自动启动，软件仍可正常使用。',
    tools: <Tool label="刷新" doing={again && '刷新中'} first act={readAgain} />,
  }
  const stand = (fig: Standing['fig'], line: string): Standing => ({ icon: 'off', text: '开机启动', cap: '自动启动', fig, line })
  if (load.step === 'loading')
    return (
      <Frame {...frame} view="loading" now={stand(null, '正在读取')} picture={{ alt: 0.4, fleet: [] }}>
        <State line="正在读取…" />
      </Frame>
    )
  if (load.step === 'failed')
    return (
      <Frame {...frame} view="failed" tools={null} now={stand(null, '读取失败')} picture={{ alt: 0.4, fleet: [] }}>
        <State icon="warn" role="alert" title="后台项读取失败" line={load.message} action={<button type="button" className="btn" onClick={() => void reload()}>重试</button>} />
      </Frame>
    )

  const on = rows.filter(startsUp)
  // Only as many as there is room for; the figure counts them all.
  const fleet: Flyer[] = on.slice(0, ROOM).map((r) => ({
    id: r.key,
    icon: iconOf(r),
    letter: letter(r),
    name: r.name,
    text: r.group === 'keep' && r.items.some((i) => i.keep) ? '建议保留' : r.group === 'look' ? '来源不明' : '开机启动',
  }))
  /** Its balloon was clicked: its line opens and comes into view. */
  const point = (key: string) => {
    if (!opened.includes(key)) turn(key)
    document.querySelector(`.row[data-link="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' })
  }
  /** The entry an item was closed with, while it can still be put back. */
  const closedWith = (item: BackgroundItem) => entries.find((e) => e.kind === 'close' && e.file === item.file && (e.status === 'closed' || e.status === 'pending'))
  const entryOf = (item: BackgroundItem) => (item.state === 'disabled' ? closedWith(item) : undefined)

  const run = async (did: Outcome['did'], ids: string[], work: () => Promise<Change[]>) => {
    if (applying.current) return
    applying.current = true
    setBusy((b) => ({ ...b, ...Object.fromEntries(ids.map((id) => [id, did === 'restore'])) }))
    setOutcome(null)
    try {
      setOutcome({ did, ids, changes: await work() })
    } catch (e) {
      setOutcome({ did, ids, changes: [], error: reason(e) })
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
  const know = <button type="button" className="btn sm" onClick={(e) => (void handOver(e.currentTarget), setOutcome(null))}>好</button>
  /** What was just closed and can be put back from here. */
  const undo = outcome?.did === 'close' && refused.length === 0 ? items.filter((i) => outcome.ids.includes(i.id) && closedWith(i)) : []
  /** It cannot be put back before the list says that it is off. The button is there from the start, so it never turns into another one under the pointer. */
  const undoable = !cleaning && undo.every((i) => entryOf(i) && !(i.id in busy))
  const shared = { busy, flip, entryOf, openClean, cleaning }

  return (
    <Frame
      {...frame}
      view="list"
      now={stand({ count: on.length, unit: '个' }, on.length === 0 ? '没有自动启动的软件' : on.length > ROOM ? '右侧列出全部软件' : '点气球查看详情')}
      picture={{ alt: 0.4, fleet }}
      press={point}
      foot={
        items.length > 0 &&
        (outcome && !outcome.error && refused.length === 0 && ok.length > 0 ? (
          <Call plain icon="ok" action={undo.length > 0 ? <button type="button" className="btn sm" aria-disabled={!undoable || undefined} onClick={(e) => undoable && (void handOver(e.currentTarget), flip(undo, false))}>撤销</button> : <button type="button" className="btn sm" onClick={openRecords}>查看记录</button>}>
            <b>{outcome.did === 'close' ? '已关闭' : '已恢复'} {names(ok)}</b>
            <small>{outcome.did === 'close' ? '以后不会自动启动' : '已恢复到关闭前的状态'}</small>
          </Call>
        ) : (
          <Say icon="shield">关闭后可以随时重新打开</Say>
        ))
      }
    >
      {items.length === 0 ? (
        <State icon="off" title="没有自动启动的软件" line="新安装的软件会显示在这里。" />
      ) : (
        <>
          {cleaning && <Call icon="lock">清理完成后才能使用开关。</Call>}
          {outcome?.error && (
            <Call role="alert" action={know}>
              <b>操作失败。</b>
              {outcome.error}
            </Call>
          )}
          {refused.length > 0 && (
            <Call role="alert" action={know}>
              <b>
                {names(refused) || '这一项'} {ok.length > 0 && `有 ${refused.length} 个组件`}没有{outcome!.did === 'close' ? '关闭' : '恢复'}。
              </b>
              {[...new Set(refused.map((c) => c.message))].join('；')}。
              {ok.length > 0 && `另外 ${ok.length} 个已${outcome!.did === 'close' ? '关闭' : '恢复'}。`}
            </Call>
          )}
        </>
      )}
      {unreadable.length > 0 && (
        <Call role="alert">
          <b>有 {unreadable.length} 个位置读取失败，列表可能不完整：</b>
          {unreadable.join('、')}
        </Call>
      )}
      {rows.length > 0 && (
        <div className="list">
          {rows.map((row) => (
            <AppRow key={row.key} row={row} icon={iconOf(row)} open={opened.includes(row.key)} turn={() => turn(row.key)} {...shared} />
          ))}
        </div>
      )}
      {asking && (
        <Sheet
          title={`关闭 ${names(asking)}？`}
          note="来源不明。如果是你或公司安装的工具，关闭后会停止工作。之后可以重新打开。"
          onClose={() => setAsking(null)}
          actions={
            <>
              <button type="button" className="btn" autoFocus onClick={() => setAsking(null)}>取消</button>
              <button type="button" className="btn pri" onClick={() => { shut(asking); setAsking(null) }}>关闭</button>
            </>
          }
        />
      )}
    </Frame>
  )
}

interface Shared {
  cleaning: boolean
  busy: Record<string, boolean>
  flip: (items: BackgroundItem[], off: boolean) => void
  entryOf: (item: BackgroundItem) => Entry | undefined
  openClean: () => void
}

const openLoginItems = () => void window.isweep.openSettings('loginItems')

/** `heading`: where a change under way is taking it. Only its looks: what is announced is what is true so far. */
const Switch = ({ on, heading, label, off, flip }: { on: boolean; heading?: boolean; label: string; /** Cannot be used right now; the page says why. */ off: boolean; flip: () => void }) => (
  <button type="button" role="switch" aria-checked={on} aria-busy={heading !== undefined || undefined} aria-label={label} className={(heading ?? on) ? 'sw on' : 'sw'} aria-disabled={off || undefined} onKeyDown={once} onClick={() => !off && heading === undefined && flip()} />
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
    <div className={open ? 'ids open' : 'ids'} ref={(el) => void (el && (el.inert = !open))}>
      {children}
    </div>
  )
}

/** One program on one line; its parts are under the line, on request. */
function AppRow({ row, icon, open, turn, busy, flip, entryOf, openClean, cleaning }: { row: AppGroup; icon: string; open: boolean; turn: () => void } & Shared) {
  const { items } = row
  const closable = items.filter((i) => i.canClose)
  const back = items.filter((i) => entryOf(i))
  const embedded = items.every((i) => i.scope === 'embedded')
  const orphan = items.some((i) => i.orphan)
  // Only start-up files in the user's own folder can be moved from the clean page.
  const movable = items.some((i) => i.orphan && i.scope === 'user')
  const heading = items.map((i) => busy[i.id]).find((to) => to !== undefined)
  const has = closable.length > 0 || back.length > 0
  const may = closable.length > 0
  const line = !orphan && !startsUp(row) && back.length > 0 ? '已关闭' : row.group === 'look' && !orphan ? (items.length > 1 ? `${items.length} 个组件` : items[0].what) : rowLine(row)
  const note = [rowMore(row, line), orphan && !movable && '位于系统文件夹，需要手动移除'].filter(Boolean).join('。')
  return (
    <>
      <div className="row" data-link={row.key}>
        <button type="button" className="hit" aria-expanded={open} onKeyDown={once} onClick={turn}>
          {icon ? <img className="appi" src={icon} alt="" /> : orphan ? <Tile icon="leftovers" /> : <span className="appi" aria-hidden>{letter(row)}</span>}
          <Words title={row.name} line={line} />
        </button>
        {row.group === 'look' && !orphan && startsUp(row) && <span className="tag o">来源不明</span>}
        {movable ? (
          <button type="button" className="btn sm" onClick={openClean}>去清理</button>
        ) : embedded ? (
          <button type="button" className="btn sm" aria-label={`在系统设置里开关 ${row.name}`} onClick={openLoginItems}>系统设置…</button>
        ) : has ? (
          <Switch off={cleaning} on={may} heading={heading} label={`允许 ${row.name} 开机启动`} flip={() => flip(may ? closable : back, may)} />
        ) : (
          <span className="tag">{rowStatus(items, []).text}</span>
        )}
      </div>
      {/* Opens and closes by its height. What is folded away takes neither the keyboard nor a screen reader. */}
      <Fold open={open}>
        {note && <p>{note}。</p>}
        {items.map((item) => {
          const can = item.canClose || !!entryOf(item)
          const where = item.program ?? item.file
          return (
            <div key={item.id}>
              <span className="tx">
                {/* What the line above says already is not said again. */}
                {item.label !== row.name && <code title={item.file}>{item.label}</code>}
                <small>{[item.what !== line && item.what, item.scope === 'embedded' ? '在系统设置里开关' : STATE[item.state]].filter(Boolean).join('，')}</small>
                {/* What it runs is the only clue to something iSweep does not know. */}
                {item.group === 'look' && <small className="path" title={where}>{where}</small>}
              </span>
              <Link label={`在访达中显示 ${item.label}`} act={() => void window.isweep.reveal(item.id)}>在访达中显示</Link>
              {/* A line can stand for several parts; each one that can be closed has its own switch here. */}
              {items.length > 1 && can && <Switch off={cleaning} on={item.canClose} heading={busy[item.id]} label={`允许 ${item.label} 开机启动`} flip={() => flip([item], item.canClose)} />}
            </div>
          )
        })}
      </Fold>
    </>
  )
}
