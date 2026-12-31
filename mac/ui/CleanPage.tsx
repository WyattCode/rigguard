import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { CleanId, CleanItem, CleanOutcome, Disk, Place, SpaceResult } from '../shared/types'
import { dayText, size, sizeText } from './format'
import { handOver, once } from './focus'
import { Frame, Tool } from './Frame'
import { Icon } from './Icon'
import { after, blocks, gist, inside as within, kept, leader, share, slices, tickable, type Block, type BlockId } from './layout'
import { CLEAN_META, ICON, META } from './meta'
import { Amount, Call, Link, Mark, Pick, Row, Say, State } from './Rows'
import { Sheet } from './Sheet'
import { Size } from './Size'
import type { Bag, Picture, Standing } from './sky'
import type { SpaceProps } from './SpacePage'

/** `skip`: the folders that were left out of what is ticked. */
export type Clean =
  | { step: 'loading' }
  | { step: 'ready'; items: CleanItem[]; picked: CleanId[]; skip: string[]; /** Being measured again; what is shown may be a little old. */ refreshing: boolean }
  | { step: 'working'; items: CleanItem[]; picked: CleanId[]; skip: string[]; /** What is finished, in the order it was done. */ outcomes: CleanOutcome[] }
  /** What can be cleaned could not be measured. Nothing was changed. */
  | { step: 'unlisted'; message: string }

/** What a clean did. It stays on the page until it has been looked at. */
export interface Cleaned {
  outcomes: CleanOutcome[]
  recorded: boolean
  before: Disk
  after: Disk
}

/** Where 在访达中显示 leads. */
const PLACE: Partial<Record<BlockId, Place>> = { personal: 'personal', apps: 'apps', simulators: 'simulators' }
/** What one can do about it, or why iSweep does nothing. */
const OPENED: Record<BlockId, string> = {
  personal: '个人文件需要在访达里删除',
  apps: '卸载应用：在访达里移到废纸篓',
  simulators: '删除模拟器：打开 Xcode 的设备列表',
  deps: '可清理的部分已列入清单',
  xcode: '编译中间文件已列入清单',
  dev: '可清理的缓存已列入清单',
  cache: '可清理的部分已列入清单，其余由各软件管理',
  trash: '',
}
/** What cleaning one of these comes to in practice. */
const PARTS_TIP: Partial<Record<CleanId, string>> = { devcache: '清理后，首次构建和安装会变慢', browser: '不影响登录状态、书签和历史记录' }

const amount = (bytes: number) => <Amount {...size(bytes)} />
const count = (n: number) => <Amount value={String(n)} unit="个" />
const sum = (list: { bytes: number }[]) => list.reduce((n, i) => n + i.bytes, 0)

/** The disk in one bar: what is biggest in teal, what can be cleaned in amber. */
function DiskBar({ result, list, can, picked = 0, open, busy, stop }: { /** What of the disk is still being read, and how to stop that. */ busy?: string; stop?: () => void; result: SpaceResult; list: Block[]; can: number; picked?: number; open?: () => void }) {
  const used = result.total - result.free
  const known = sum(list) + can
  // Copies that share their storage add up to more than is used.
  const fit = known > used ? used / known : 1
  const width = (bytes: number) => ({ width: `${((bytes * fit) / result.total) * 100}%` })
  return (
    <div className="disk">
      <div>
        <b>硬盘</b>
        {busy ? (
          <span className="mut busy">
            <i className="spin" aria-hidden />
            {busy}
            {stop && <button type="button" className="lnk" aria-label="取消扫描" onClick={(e) => (void handOver(e.currentTarget), stop())}>取消</button>}
          </span>
        ) : open ? <Link name="big" act={open}>占用详情</Link> : <span className="mut">共 {sizeText(result.total)}</span>}
      </div>
      <div className="stk" role="img" aria-label={`已用 ${sizeText(used)}，共 ${sizeText(result.total)}`}>
        {list.map((b, i) => <i key={b.id} style={{ ...width(b.bytes), background: `var(--k${Math.min(3, i)})` }} />)}
        <i style={{ ...width(Math.max(0, used - known)), background: 'var(--other)' }} />
        {can > 0 && <i className="can" style={width(can)} />}
      </div>
      <div>
        <span className="mut">可用 {sizeText(result.free)}</span>
        {/* A small clean does not change the figure as it is written; then it says how much more there will be. */}
        {picked >= 1e6 && <span className="to">{sizeText(result.free + picked) === sizeText(result.free) ? `可腾出 ${sizeText(picked)}` : `清理后 ${sizeText(result.free + picked)}`}</span>}
      </div>
    </div>
  )
}

/** The disk is still being read. */
export interface Going {
  /** What of it, in words. */
  doing: string
  /** macOS may yet ask about folders of one's own. */
  asks: boolean
}

/**
 * The result of an analysis: what iSweep can delete for you, and how the disk looks before and after.
 * `part`: the disk has not all been read: that is still going on, or was stopped. What takes up most is then not known.
 */
export function Result(props: SpaceProps & { result: SpaceResult; note?: string; part?: Going | 'none'; /** How far the reading is, line by line. */ progress?: ReactNode }) {
  const { result, note, part: partly, progress, clean, cleaned, cleanError, dismissError, lastClean, toggle, toggleFolders, pickAll, recheck, start, reloadClean, analyze, openAccess, openRecords, confirming, afterConfirm, commands, open: visit, back: leave, finish } = props
  // The list is the page itself; anything else is opened on it. What is biggest is there once all of it has been read.
  const going = typeof partly === 'object' ? partly : undefined
  const drill = props.drill === 'list' || (partly && !props.drill?.startsWith('pick:')) ? undefined : props.drill
  const [asking, setAsking] = useState<'no' | 'measuring' | 'ask'>('no')
  confirming.current = asking !== 'no'
  const request = useRef(0)
  /** When the question came up. */
  const asked = useRef(0)
  const ask = async () => {
    const no = ++request.current
    setAsking('measuring')
    const fresh = await recheck()
    if (no !== request.current) return
    asked.current = Date.now()
    setAsking(fresh ? 'ask' : 'no')
    if (fresh) return
    // No question after all; whatever waited for it can go ahead.
    confirming.current = false
    afterConfirm()
  }
  const cancel = () => {
    request.current++
    setAsking('no')
    confirming.current = false
    afterConfirm()
  }

  const listed = clean?.step === 'ready' || clean?.step === 'working' ? clean : null
  const items = listed?.items ?? []
  const picked = listed?.picked ?? []
  const skip = listed?.skip ?? []
  const refreshing = clean?.step === 'ready' && clean.refreshing
  const working = clean?.step === 'working'
  /** Cleaned a moment ago, all of it. It is listed as done, not offered again. */
  const done = new Set(cleaned?.outcomes.filter((o) => o.failed === 0 && (o.freed > 0 || !!o.moved)).map((o) => o.id))
  const cards = items.filter((i) => tickable(i) && !(done.has(i.id) && refreshing))
  const chosen = cards.filter((i) => picked.includes(i.id))
  /** How much of it goes. */
  const part = (i: CleanItem) => after(i, skip)
  const bytes = chosen.reduce((n, i) => n + part(i), 0)
  // Leftover start-up files are counted, not weighed: they take up next to nothing.
  const weighed = cards.filter((i) => i.id !== 'leftovers')
  const possible = sum(weighed)
  const onlyMoves = chosen.length > 0 && chosen.every((i) => i.id === 'leftovers')
  const files = chosen.find((i) => i.id === 'leftovers')
  const unread = items.filter((i) => i.state === 'denied' && i.id !== 'trash')
  const sheet = asking === 'measuring' ? 'measuring' : asking === 'ask' && chosen.length > 0 ? 'ask' : null
  // Also while the list is measured again: pressing it measures once more and asks with those numbers.
  const can = !working && !cleaned && chosen.length > 0

  // The menu bar reaches the same actions as the page.
  useEffect(() => {
    const here = asking === 'no' && !drill
    commands.current = {
      clean: () => can && here && void ask(),
      pickAll: () => {
        if (!here) return
        // What the last clean came to is on screen: on to what is left.
        if (cleaned) finish('list')
        pickAll()
      },
    }
    return () => {
      commands.current = {}
    }
  })
  // What is opened is a page of its own. The keyboard goes to its back button, and on the way back to where it was
  // opened from, with the page scrolled as it was.
  const from = useRef<{ name?: string; top: number }[]>([])
  const depth = useRef(drill)
  const open = (id: NonNullable<typeof drill>) => {
    from.current.push({ name: document.activeElement?.closest<HTMLElement>('[data-name]')?.dataset.name, top: document.querySelector('.main')?.scrollTop ?? 0 })
    visit(id)
  }
  useLayoutEffect(() => {
    const was = depth.current
    depth.current = drill
    if (was === drill) return
    // One step back up: from a thing to the list it is in, or from that to the first page.
    const up = was && (!drill || (drill === 'big' && was !== 'big')) ? from.current.pop() : undefined
    if (!drill) from.current = []
    if (up) {
      document.querySelector('.main')?.scrollTo(0, up.top)
      const at = up.name && document.querySelector<HTMLElement>(`[data-name="${up.name}"]`)
      if (at) return at.focus({ preventScroll: true })
    }
    if (drill && document.activeElement === document.body) document.querySelector<HTMLElement>('.pane [data-back]')?.focus()
  }, [drill])
  // The button that started the clean is gone while it runs; afterwards the keyboard is back among the actions.
  const ran = useRef(working)
  useEffect(() => {
    const at = document.activeElement
    if (ran.current && !working && (at === document.body || at?.closest('.nav'))) document.querySelector<HTMLElement>('.pane [data-first]')?.focus()
    ran.current = working
  }, [working])
  // Between the analysis and the list there is nothing to press; with the list the keyboard is at its main button.
  const shown = !!listed
  useEffect(() => {
    if (shown && document.activeElement === document.body) document.querySelector<HTMLElement>('.pane [data-first]')?.focus({ preventScroll: true })
  }, [shown])
  // Escape is the back button.
  useEffect(() => {
    if (!drill) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.getElementById('root')!.inert && leave()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drill, leave])

  const used = result.total - result.free
  const lead = result.categories.some((c) => c.id === props.lead) ? props.lead : leader(result.categories)
  // What can be cleaned has a piece of the disk of its own, so the others are shown without it.
  const list = blocks(kept(result, weighed), lead, META)
  const bar = { result, list, can: possible, busy: going?.doing, stop: cleaned ? undefined : () => props.cancel() }
  const details = partly ? undefined : () => open('big')

  // ---- the picture ----
  const bag = (i: CleanItem, on: boolean): Bag => ({
    id: i.id,
    name: CLEAN_META[i.id].title,
    bytes: on ? part(i) : i.bytes,
    text: `${i.id === 'leftovers' ? `${i.count} 个` : sizeText(on ? part(i) : i.bytes)}${working || cleaned ? '' : on ? '，已选' : '，没选'}`,
    on,
  })
  /** The less there is to let go, the higher it flies. */
  const height = cards.length ? 0.45 + Math.max(0, 5 - cards.length) * 0.06 : 1
  const hanging: Picture = { alt: clean?.step === 'unlisted' ? 0.3 : listed ? height : 0.45, bags: cards.map((i) => bag(i, picked.includes(i.id))) }
  const free: Standing = { ...(going ? { icon: 'spin', text: '正在扫描' } : partly ? { icon: 'info', text: '扫描没有完成' } : { icon: 'ok', ok: true, text: '扫描完成' }), cap: '硬盘还剩', fig: { bytes: result.free }, line: `共 ${sizeText(result.total)}` }

  // ---- what is opened ----
  if (drill === 'pick:devcache' || drill === 'pick:browser') {
    const item = cards.find((i) => `pick:${i.id}` === drill)
    if (item && !working && !cleaned) {
      const on = picked.includes(item.id)
      const total = on ? part(item) : 0
      return (
        <Frame
          view={drill}
          title={CLEAN_META[item.id].title}
          line={`共 ${sizeText(item.bytes)}，已选 ${sizeText(total)}`}
          picture={hanging}
          press={(id) => toggle(id as CleanId)}
          now={{ ...free, cap: '已选', fig: { bytes }, line: `可清理 ${sizeText(possible)}` }}
          foot={
            <>
              <Say icon="info">{PARTS_TIP[item.id]}</Say>
              <button type="button" className="btn pri big" onKeyDown={once} onClick={leave}>完成</button>
            </>
          }
        >
          <div className="list">
            {slices(item).map((s) => (
              <Pick key={s.name} title={s.name} line={s.line} right={amount(s.bytes)} checked={on && !s.keys.every((k) => skip.includes(k))} toggle={() => toggleFolders(item.id, s.keys)} link={item.id} slice />
            ))}
          </div>
        </Frame>
      )
    }
  } else if (drill) {
    const block = list.find((b) => b.id === drill)
    if (block) return <Detail block={block} picture={hanging} now={{ ...free, cap: block.title, fig: { bytes: block.bytes }, line: share(block.bytes, used) }} />
    const rest = Math.max(0, used - sum(list) - possible)
    // One measure for all of them, also for what is left over: often that is the most.
    const most = Math.max(1, rest, list[0]?.bytes ?? 0)
    return (
      <Frame view="big" title="占用详情" line="这里只显示大小，不会删除。" picture={hanging} now={{ ...free, cap: '硬盘已用', fig: { bytes: used }, line: `共 ${sizeText(result.total)}，还剩 ${sizeText(result.free)}` }} foot={<DiskBar {...bar} />}>
        <div className="list">
          {list.map((b) => <Big key={b.id} block={b} open={open} bar={b.bytes / most} />)}
          {rest > 1e9 && <Row icon="disk" title="系统和其他文件" line="没有扫描的部分" look="off" bar={rest / most} rest right={amount(rest)} />}
        </div>
      </Frame>
    )
  }

  // ---- cleaning ----
  if (clean?.step === 'working') {
    const ready = clean.outcomes
    const got = ready.reduce((n, o) => n + o.freed, 0)
    const at = chosen.findIndex((i) => !ready.some((o) => o.id === i.id))
    return (
      <Frame
        view="working"
        title={onlyMoves ? '正在移到废纸篓' : '正在清理'}
        line="文件较多时需要一两分钟，请不要退出。"
        picture={{ alt: Math.min(0.95, height + ready.length * 0.1), falls: true, bags: cards.filter((i) => !ready.some((o) => o.id === i.id && !o.failed)).map((i) => bag(i, picked.includes(i.id))) }}
        now={onlyMoves ? { icon: 'spin', text: '正在清理', cap: '启动项', fig: { count: files!.count, unit: '个' }, line: '移到废纸篓' } : { icon: 'spin', text: '正在清理', cap: '已腾出', fig: { bytes: got }, line: `共 ${sizeText(bytes)}` }}
        foot={
          <>
            <Say icon="info">清理开始后不能中途停止</Say>
            <div className="prog" role="progressbar" aria-label="清理进度" aria-valuemin={0} aria-valuemax={chosen.length} aria-valuenow={ready.length}>
              <i style={{ width: `${((ready.length + 0.3) / Math.max(1, chosen.length)) * 92 + 4}%` }} />
            </div>
          </>
        }
      >
        <div className="list">
          {chosen.map((i, n) => {
            const o = ready.find((r) => r.id === i.id)
            return (
              <Row
                key={i.id}
                icon={ICON[i.id]}
                title={CLEAN_META[i.id].title}
                line={o ? (o.failed ? `${o.failed} 处没有删除` : o.moved ? '已移到废纸篓' : '已清理') : n === at ? (i.id === 'leftovers' ? '正在移到废纸篓' : '正在清理') : '等待'}
                look={o ? '' : 'pickd'}
                right={<>{i.id === 'leftovers' ? count(o ? (o.moved ?? 0) : i.count) : amount(o ? o.freed : part(i))}{o?.failed ? <Icon name="warn" /> : <Mark state={o ? 'done' : n === at ? 'now' : 'wait'} />}</>}
              />
            )
          })}
        </div>
      </Frame>
    )
  }

  // ---- what it came to ----
  if (cleaned) {
    const freed = cleaned.outcomes.reduce((n, o) => n + o.freed, 0)
    const moved = cleaned.outcomes.reduce((n, o) => n + (o.moved ?? 0), 0)
    const failed = cleaned.outcomes.filter((o) => o.failed > 0)
    const gone = cleaned.outcomes.filter((o) => o.freed > 0 || !!o.moved)
    const [was, is] = [cleaned.before.free, cleaned.after.free]
    // Said only when the two figures differ as written: "from 439 GB to 439 GB" tells nobody anything.
    const space = is - was >= freed / 2 ? (sizeText(was) === sizeText(is) ? `可用 ${sizeText(is)}` : `可用 ${sizeText(was)} → ${sizeText(is)}`) : '可用空间稍后更新'
    const picture: Picture = { alt: gone.length ? 1 : 0.5, falls: true, bags: cards.map((i) => bag(i, false)) }
    const unwritten = !cleaned.recorded && <Call role="alert"><b>清理完成，但记录没有保存。</b>请检查硬盘是否可写。</Call>
    // Always a way out to the first page, also when nothing is left to clean.
    const next = (beside: ReactNode) => (
      <div className={beside ? 'two' : undefined}>
        {beside}
        <button type="button" className="btn pri big" data-first onKeyDown={once} onClick={() => finish('home')}>回首页</button>
      </div>
    )
    if (!gone.length)
      return (
        <Frame
          view="cleaned"
          title={<span role="alert">没有删除任何内容</span>}
          line={failed.length ? '文件可能正在使用，或者没有权限。' : '选中的内容已经不存在。'}
          picture={picture}
          now={{ icon: 'warn', text: '没有删除', cap: '腾出', fig: { bytes: 0 }, line: '文件没有变动' }}
          foot={<>{failed.length > 0 && <Say icon="info">退出相关软件后再试</Say>}{next(cards.length > 0 && <button type="button" className="btn big" onKeyDown={once} onClick={() => finish('list')}>回到清单</button>)}</>}
        >
          {unwritten}
          <div className="list">
            {failed.map((o) => <Row key={o.id} icon={ICON[o.id]} title={CLEAN_META[o.id].title} line={`${o.failed} 处没有删除`} />)}
          </div>
        </Frame>
      )
    return (
      <Frame
        view="cleaned"
        title={freed > 0 ? '已清理的内容' : '已移到废纸篓'}
        line={moved > 0 ? '启动项在废纸篓里，清空前可以放回原处。' : undefined}
        picture={picture}
        now={freed > 0 ? { icon: failed.length ? 'warn' : 'ok', ok: !failed.length, text: failed.length ? '部分没有删除' : '清理完成', cap: '腾出', fig: { bytes: freed, rise: 0 }, line: space } : { icon: 'ok', ok: true, text: '清理完成', cap: '移到废纸篓', fig: { count: moved, unit: '个' }, line: '清空前可以放回' }}
        foot={
          next(<button type="button" className="btn big" onClick={openRecords}>查看记录</button>)
        }
      >
        {failed.length > 0 && <Call role="alert"><b>没有删除：{failed.map((o) => `${CLEAN_META[o.id].title} ${o.failed} 处`).join('、')}。</b>文件可能正在使用，退出相关软件后再试。</Call>}
        {unwritten}
        <div className="list">
          {gone.map((o) => <Row key={o.id} lead={o.failed ? <Icon name="warn" /> : <Mark state="done" />} title={CLEAN_META[o.id].title} right={o.moved ? count(o.moved) : amount(o.freed)} />)}
        </div>
        {cards.length > 0 && (
          <Call plain icon="info" action={<button type="button" className="btn sm" onKeyDown={once} onClick={() => finish('list')}>继续清理</button>}>
            <b>还有 {cards.length} 项可以清理</b>
            <small>{cards.map((i) => CLEAN_META[i.id].title).join('、')}</small>
          </Call>
        )}
        {result.total > 0 && <DiskBar {...bar} />}
      </Frame>
    )
  }

  // ---- choosing ----
  // The Trash that could not be read is said in a line of its own: what is missing, and the way to it.
  const trashDenied = (items.find((i) => i.id === 'trash') ?? result.categories.find((c) => c.id === 'trash'))?.state === 'denied'
  const refused = result.categories.some((c) => c.id !== 'trash' && (c.state === 'denied' || c.state === 'partial')) || unread.length > 0
  const slow = result.categories.some((c) => c.state === 'timeout')
  const allow = <button type="button" className="btn sm" onClick={openAccess}>授权…</button>
  const calls = (
    <>
      {cleanError && (
        <Call role="alert" action={<button type="button" className="btn sm" onClick={(e) => (void handOver(e.currentTarget), dismissError())}>好</button>}>
          <b>清理没有完成。</b>
          {cleanError}
          {note && <small>{note}</small>}
        </Call>
      )}
      {/* One line for every reason the numbers are off. */}
      {refused || slow ? (
        <Call icon={refused ? 'lock' : 'info'} action={refused && allow}>
          <b>{[refused && '部分位置没有权限', slow && '部分位置文件太多，没有扫完'].filter(Boolean).join('；')}</b>，实际占用更大。
        </Call>
      ) : (
        trashDenied && <Call icon="lock" action={allow}><b>没有权限查看废纸篓</b>，大小未知。</Call>
      )}
      {result.overlap && <Call plain icon="info">部分文件共用同一份存储，各类相加会大于实际占用。</Call>}
      {note && !cleanError && <Call>{note}</Call>}
    </>
  )
  const most = (
    <>
      <DiskBar {...bar} open={list.length > 3 ? details : undefined} />
      {/* Not while it is read: which are the biggest would change from one moment to the next. */}
      {list.length > 0 && !partly && <h2 className="hd">占用最多</h2>}
      {progress}
      <div className="list">{(partly ? [] : list.slice(0, 3)).map((b) => <Big key={b.id} block={b} open={open} />)}</div>
    </>
  )
  const again = !going && <Tool label="重新扫描" hint="重新扫描（⌘R）" act={analyze} />
  /** The questions of macOS come while the list is already up. */
  const asks = going?.asks && <Say icon="info">macOS 询问能否访问文件夹时，请点“允许”</Say>
  if (clean?.step === 'unlisted')
    return (
      <Frame view="unlisted" title={<span role="alert">清单读取失败</span>} line={clean.message} picture={hanging} now={free} foot={<><Say icon="info">文件没有变动</Say><button type="button" className="btn pri big" data-first onKeyDown={once} onClick={reloadClean}>重试</button></>}>
        {calls}
        {most}
      </Frame>
    )
  if (!listed)
    return (
      <Frame view="listing" title="选择要清理的内容" picture={hanging} now={free}>
        <State line="正在读取清单…" />
        <DiskBar {...bar} open={details} />
      </Frame>
    )
  if (!cards.length)
    return (
      <Frame
        view="empty"
        title="没有可清理的内容"
        line={lastClean ? `上次清理：${dayText(lastClean.at)}，腾出 ${sizeText(lastClean.freed)}。` : '过段时间可以再扫描一次。'}
        picture={hanging}
        now={free}
        foot={
          <>
          {asks}
          <div className={going ? undefined : 'two'}>
            {!going && <button type="button" className="btn big" onKeyDown={once} onClick={analyze}>重新扫描</button>}
            <button type="button" className="btn pri big" data-first onKeyDown={once} onClick={() => finish('home')}>回首页</button>
          </div>
          </>
        }
      >
        {calls}
        {most}
      </Frame>
    )
  return (
    <Frame
      view="choose"
      title="选择要清理的内容"
      line={
        <>
          找到 {cards.length} 项，已选 {chosen.length} 项
          {chosen.length < cards.length && <button type="button" className="lnk" aria-disabled={refreshing || undefined} onClick={(e) => (void handOver(e.currentTarget), pickAll())}>全选</button>}
        </>
      }
      tools={again}
      picture={hanging}
      press={(id) => toggle(id as CleanId)}
      now={{
        ...free,
        ...(cleanError && { icon: 'warn', ok: false, text: '清理没有完成' }),
        cap: '已选',
        fig: onlyMoves ? { count: files!.count, unit: '个' } : { bytes },
        line: `可清理 ${sizeText(possible)}`,
      }}
      foot={
        <>
          {asks || <Say icon="shield">{chosen.length ? '删除前会再确认一次' : '请先勾选要清理的内容'}</Say>}
          {/* With nothing ticked the button only looks disabled: a disabled button would drop the keyboard. */}
          <button type="button" className="btn pri big" data-first aria-disabled={!can || undefined} onKeyDown={once} onClick={() => can && void ask()}>
            {chosen.length === 0 ? '清理' : onlyMoves ? '移到废纸篓' : <span>清理 <Size bytes={bytes} /></span>}
          </button>
        </>
      }
    >
      {calls}
      <div className="list">
        {cards.map((i) => {
          const { title, line } = CLEAN_META[i.id]
          const on = picked.includes(i.id)
          return (
            <Pick
              key={i.id}
              icon={ICON[i.id]}
              title={title}
              line={i.state === 'partial' ? '部分没有权限，实际更大' : i.state === 'timeout' ? '没有扫完，实际更大' : line}
              hint={line}
              checked={on && part(i) < i.bytes ? 'mixed' : on}
              toggle={() => toggle(i.id)}
              link={i.id}
              open={slices(i).length > 1 ? { label: `挑选${title}里的内容`, name: `pick:${i.id}`, go: () => open(`pick:${i.id}` as 'pick:devcache') } : undefined}
              right={i.id === 'leftovers' ? count(i.count) : amount(on ? part(i) : i.bytes)}
            />
          )
        })}
      </div>
      <DiskBar {...bar} picked={bytes} open={details} />

      {/* One sheet whose contents change, so the window does not flash between the steps. */}
      {sheet && (
        <Sheet
          title={onlyMoves ? '移到废纸篓？' : `清理这 ${chosen.length} 项？`}
          busy={sheet === 'measuring' ? '正在计算…' : undefined}
          note={
            // The same element in both steps, so a screen reader hears the question arrive.
            <span role="status">
              {sheet === 'measuring'
                ? '正在按最新内容计算大小。'
                : onlyMoves
                  ? `${files!.count} 个启动项会移到废纸篓，清空前可以放回。`
                  : `共 ${sizeText(bytes)}，删除后无法恢复。${picked.includes('trash') ? '废纸篓也会清空。' : ''}`}
            </span>
          }
          onClose={cancel}
          actions={
            <>
              {/* Measuring a big cache can take a while; there has to be a way out other than Escape. */}
              <button type="button" className="btn" autoFocus onClick={cancel}>取消</button>
              {/* Never the button Return presses, and not drawn as the one to press. */}
              <button
                type="button"
                className="btn"
                aria-disabled={sheet === 'measuring' || undefined}
                onClick={() => {
                  // A click that was already on its way when the question appeared is not an answer to it.
                  if (sheet !== 'ask' || Date.now() - asked.current < 400) return
                  setAsking('no')
                  start()
                }}
              >
                {onlyMoves ? '移到废纸篓' : sheet === 'ask' ? `删除 ${sizeText(bytes)}` : '删除'}
              </button>
            </>
          }
        >
          {sheet === 'ask' && (
            <>
              <ul>
                {chosen.map((i) => {
                  const out = slices(i).filter((s) => s.keys.every((k) => skip.includes(k)))
                  return (
                    <li key={i.id}>
                      <span>
                        {CLEAN_META[i.id].title}
                        <b>{i.id === 'leftovers' ? `${i.count} 个` : sizeText(part(i))}</b>
                      </span>
                      {out.length > 0 && <small>不含 {out.map((s) => s.name).join('、')}</small>}
                      {i.id === 'simulators' && <small>里面的应用数据会一起删除</small>}
                      {i.startup?.map((f) => <small key={f.file}>{f.name}，{f.file}</small>)}
                    </li>
                  )
                })}
              </ul>
              {(chosen.some((i) => i.state === 'partial' || i.state === 'timeout') || (files && !onlyMoves)) && (
                <p>
                  {chosen.some((i) => i.state === 'partial' || i.state === 'timeout') && '部分内容没有扫完，实际删除的可能更多。'}
                  {files && !onlyMoves && '启动项会移到废纸篓。'}
                </p>
              )}
            </>
          )}
        </Sheet>
      )}
    </Frame>
  )
}

/** One of the biggest things; it opens when there is something to see in it. */
function Big({ block: b, open, bar }: { block: Block; open: (id: BlockId) => void; bar?: number }) {
  const line = gist(b) || (b.id in META ? META[b.id as keyof typeof META].line : '')
  const inside = b.parts.length > 0 && b.state !== 'denied'
  return (
    <Row
      icon={b.state === 'denied' ? 'lock' : ICON[b.id]}
      title={b.title}
      line={line}
      hint={line}
      bar={bar}
      look={b.state === 'denied' ? 'off' : ''}
      right={b.state === 'denied' ? <span className="sz no">–</span> : amount(b.bytes)}
      name={`big:${b.id}`}
      label={`${b.title}，${sizeText(b.bytes)}，查看详情`}
      onClick={inside ? () => open(b.id) : undefined}
    />
  )
}

/** One of the biggest things opened up. iSweep deletes nothing here. */
function Detail({ block, picture, now }: { block: Block; picture: Picture; now: Standing }) {
  const { id, title } = block
  const parts = block.parts.filter((p) => p.bytes > 0 || p.state === 'denied')
  const top = parts.slice(0, 7)
  const rest = parts.slice(7)
  const place = PLACE[id]
  const most = Math.max(1, parts[0]?.bytes ?? 0)
  const what = id === 'apps' ? '个应用' : '项'
  const why = (p: Block['parts'][number]): ReactNode => (p.state === 'denied' ? '没有权限' : p.state === 'timeout' ? '没有扫完，实际更大' : p.state === 'partial' ? '部分没有权限，实际更大' : undefined)
  return (
    <Frame
      view={id}
      title={title}
      line={`共${within(block)}，按大小排列`}
      picture={picture}
      now={now}
      foot={
        <>
          {OPENED[id] && <Say icon="info">{OPENED[id]}</Say>}
          {place && <button type="button" className="btn big" onClick={() => void window.isweep.show(place)}>在访达中显示</button>}
        </>
      }
    >
      <div className="list">
        {top.map((p, i) => (
          // The same app can be in both Applications folders.
          <Row key={`${i} ${p.name}`} icon={ICON[id]} title={p.name} line={why(p)} bar={p.bytes / most} right={p.state === 'denied' ? <span className="sz no">–</span> : amount(p.bytes)} />
        ))}
        {rest.length > 0 && <Row icon={ICON[id]} title={`其余 ${rest.length} ${what}`} bar={Math.min(1, sum(rest) / most)} right={amount(sum(rest))} />}
      </div>
    </Frame>
  )
}
