import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Category, CategoryId, CleanId, CleanItem, CleanOutcome, Disk, Place, SpaceResult } from '../shared/types'
import { Dial, type Key } from './Dial'
import { dayText, size, sizeText } from './format'
import { handOver, once } from './focus'
import { Frame } from './Frame'
import { kept, leader, ring, share, tickable } from './layout'
import { META } from './meta'
import { glide } from './motion'
import { Amount, Call, Group, Mark, Row, Tile } from './Rows'
import { Sheet } from './Sheet'
import { Size } from './Size'
import type { SpaceProps } from './SpacePage'

/** `line` fits on a row; `about` is the whole of it, said before anything is deleted. */
export const CLEAN_META: Record<CleanId, { title: string; line: string; about: string }> = {
  logs: { title: '崩溃记录和过期日志', line: '两周没写过的日志', about: '崩溃报告，和两周没写过的日志' },
  browser: { title: '浏览器缓存', line: '不含密码、Cookie 和历史记录', about: '不含密码、Cookie、历史。先关浏览器更干净' },
  devcache: { title: '开发工具缓存', line: '下次安装或构建时重新生成', about: '下次安装或构建时重新下载、生成' },
  simulators: { title: '不可用的模拟器', line: '对应的系统版本已经没有了', about: '系统版本已经没有了。里面的应用数据会一起删除' },
  leftovers: { title: '卸载残留的启动项', line: '软件已卸载，启动项还在', about: '程序已经不在。移到废纸篓，几乎不占空间' },
  trash: { title: '废纸篓', line: '清空后无法找回', about: '清空后无法找回' },
}

export type Clean =
  | { step: 'loading' }
  | { step: 'ready'; items: CleanItem[]; picked: CleanId[]; /** Being measured again; what is shown may be a little old. */ refreshing: boolean }
  | { step: 'working'; items: CleanItem[]; picked: CleanId[] }
  /** What can be cleaned could not be measured. Nothing was changed. */
  | { step: 'unlisted'; message: string }

/** What a clean did. It stays on the page until the disk is read again. */
export interface Cleaned {
  outcomes: CleanOutcome[]
  recorded: boolean
  before: Disk
  after: Disk
}

/** Where 在访达中显示 leads for a category. */
const PLACE: Partial<Record<CategoryId, Place>> = { personal: 'personal', apps: 'apps', dev: 'simulators' }
const DRILL: Record<CategoryId, string> = {
  personal: 'iSweep 不删个人文件。想清理，在访达里自己删。',
  apps: 'iSweep 不卸载应用。想卸载，在访达里把它移到废纸篓。',
  dev: 'iSweep 只清理其中的缓存，其余的不动。不用的模拟器请在 Xcode 里删除。',
  cache: 'iSweep 只清理其中的浏览器缓存和过期日志，其余的由各软件自己管理。',
  trash: '',
}

const amount = (bytes: number) => <Amount {...size(bytes)} />
const sum = (list: { bytes: number }[]) => list.reduce((n, i) => n + i.bytes, 0)

/** What a category mostly is, or why its figure is short. */
function about(category: Category) {
  if (category.state === 'denied') return '没有权限读取'
  if (category.state === 'timeout') return '文件太多，没读完，实际更大'
  if (category.state === 'partial') return '部分没有权限，实际更大'
  const top = [...category.parts].filter((p) => p.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 2)
  return top.length ? top.map((p) => `${p.name} ${sizeText(p.bytes)}`).join('，') : META[category.id].line
}

/** The result of an analysis: the disk as a ring, what iSweep can delete for you, and what takes up the most. */
export function Result(props: SpaceProps & { result: SpaceResult; note?: string }) {
  const { result, note, clean, cleaned, cleanError, dismissError, lastClean, toggle, pickAll, recheck, start, reloadClean, analyze, openAccess, openRecords, confirming, afterConfirm, commands } = props
  const [asking, setAsking] = useState<'no' | 'measuring' | 'ask'>('no')
  const [drill, setDrill] = useState<CategoryId | null>(null)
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
  const refreshing = clean?.step === 'ready' && clean.refreshing
  const working = clean?.step === 'working'
  /** Cleaned a moment ago, all of it. It is listed as done, not offered again. */
  const done = new Set(cleaned?.outcomes.filter((o) => o.failed === 0 && (o.freed > 0 || !!o.moved)).map((o) => o.id))
  const gone = (item: CleanItem) => done.has(item.id) && (refreshing || !tickable(item))
  const cards = items.filter((i) => tickable(i) && !gone(i))
  const chosen = cards.filter((i) => picked.includes(i.id))
  const bytes = sum(chosen)
  // Leftover start-up files are counted, not weighed: they take up next to nothing.
  const weighed = cards.filter((i) => i.id !== 'leftovers')
  const possible = sum(weighed)
  const onlyMoves = chosen.length > 0 && chosen.every((i) => i.id === 'leftovers')
  const action = onlyMoves ? '移到废纸篓' : `清理 ${sizeText(bytes)}`
  const unread = items.filter((i) => i.state === 'denied' && i.id !== 'trash')
  const sheet = asking === 'measuring' ? 'measuring' : asking === 'ask' && chosen.length > 0 ? 'ask' : null
  const can = !refreshing && !working && chosen.length > 0

  // The menu bar reaches the same actions as the toolbar.
  useEffect(() => {
    const here = asking === 'no' && !drill
    commands.current = { clean: () => can && here && void ask(), pickAll: () => here && pickAll(), back: drill ? leave : undefined }
    return () => {
      commands.current = {}
    }
  })
  // A category is a page of its own. The keyboard goes to its back button, and on the way back to the line it was
  // opened from, with the list scrolled as it was.
  const from = useRef<{ id: CategoryId; top: number } | null>(null)
  const open = (id: CategoryId) => {
    from.current = { id, top: document.querySelector('.col')?.scrollTop ?? 0 }
    glide('on', false, () => setDrill(id))
  }
  const leave = () => glide('back', false, () => setDrill(null))
  useLayoutEffect(() => {
    if (drill) return document.querySelector<HTMLElement>('.frame [data-first]')?.focus()
    if (!from.current) return
    const { id, top } = from.current
    from.current = null
    document.querySelector('.col')?.scrollTo(0, top)
    document.querySelector<HTMLElement>(`[data-name="${id}"]`)?.focus({ preventScroll: true })
  }, [drill])
  // The button that started the clean is gone while it runs; afterwards the keyboard is back among the actions.
  const ran = useRef(working)
  useEffect(() => {
    const at = document.activeElement
    if (ran.current && !working && (at === document.body || at?.closest('.seg'))) document.querySelector<HTMLElement>('.frame [data-first]')?.focus()
    ran.current = working
  }, [working])
  // Escape leaves the look inside a category, like the back button.
  useEffect(() => {
    if (!drill) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && leave()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drill])

  const used = result.total - result.free
  const lead = result.categories.some((c) => c.id === props.lead) ? props.lead : leader(result.categories)
  // What can be cleaned is a part of the ring of its own, so the categories are shown without it.
  const left = kept(result, weighed)
  const { arcs, others } = ring(result, lead, weighed, picked)
  const leadLeft = left.categories.find((c) => c.id === lead)
  const refused = result.categories.some((c) => c.state === 'denied' || c.state === 'partial') || unread.length > 0
  const slow = result.categories.some((c) => c.state === 'timeout')
  const full = `已用 ${sizeText(used)}，共 ${sizeText(result.total)}`
  const keys = [
    result.other > 0 && { tone: 'other', name: '其他', text: sizeText(result.other) },
    leadLeft && leadLeft.bytes > 0 && { tone: 'lead', name: META[lead].title, text: sizeText(leadLeft.bytes) },
    others > 0 && { tone: 'rest', name: `其余 ${others} 类`, text: sizeText(sum(left.categories.filter((c) => c.id !== lead))) },
  ].filter(Boolean) as Key[]

  const drilled = drill && left.categories.find((c) => c.id === drill)
  if (drilled) return <Detail category={drilled} used={used} total={result.total} back={leave} />

  if (working)
    return (
      <Frame title="空间清理">
        <div className="pic">
          <Dial busy total={result.total} arcs={arcs} cap={onlyMoves ? '正在移到废纸篓' : '正在清理'} bytes={bytes} note={`共 ${chosen.length} 项`} keys={[...keys, { tone: 'can', name: '正在清理', text: sizeText(bytes) }]} />
        </div>
        <div className="col">
          <div className="head" role="status">
            <h2>正在清理</h2>
            <p>文件多时需要一两分钟，请不要退出。删掉的不会回来。</p>
            <div className="pbar going" role="progressbar" aria-label="正在清理"><i /></div>
          </div>
          <div className="list">
            {chosen.map((i) => (
              <Row key={i.id} slim lead={<Tile icon={i.id} />} title={CLEAN_META[i.id].title} right={i.id === 'leftovers' ? <Amount value={String(i.count)} unit="个" /> : amount(i.bytes)} />
            ))}
          </div>
        </div>
      </Frame>
    )

  // What the last clean came to, until something more is ticked.
  const freed = cleaned?.outcomes.reduce((n, o) => n + o.freed, 0) ?? 0
  const moved = cleaned?.outcomes.reduce((n, o) => n + (o.moved ?? 0), 0) ?? 0
  const failed = cleaned?.outcomes.filter((o) => o.failed > 0) ?? []
  const after = cleaned && chosen.length === 0 ? cleaned : null
  const deleted = after?.outcomes.filter((o) => o.freed > 0 || !!o.moved) ?? []
  const figure = after && freed > 0 ? { cap: '已经腾出', bytes: freed, note: `现在可用 ${sizeText(result.free)}` } : possible > 0 ? { cap: '可以腾出', bytes: possible, note: full } : { cap: '现在可用', bytes: result.free, note: full }
  const sub = after
    ? [
        // Said only when the two figures differ as written: "from 439 GB to 439 GB" tells nobody anything.
        after.after.free - after.before.free >= freed / 2 && freed > 0
          ? sizeText(after.before.free) !== sizeText(after.after.free) && `可用空间从 ${sizeText(after.before.free)} 变成 ${sizeText(after.after.free)}。`
          : freed > 0 && '本地快照等原因，可用空间可能过一会儿才变化。',
        moved > 0 && '启动项移到了废纸篓，清空前可以放回。',
        after.recorded && '已经记在“记录”里。',
      ]
        .filter(Boolean)
        .join('')
    : ''

  // The Trash that could not be read is a line of its own: it says what is missing and offers the way to it.
  const trashItem = items.find((i) => i.id === 'trash')
  const trashDenied = trashItem ? trashItem.state === 'denied' : result.categories.find((c) => c.id === 'trash')?.state === 'denied'
  const big = left.categories
    .filter((c) => c.id !== 'trash' && (c.bytes > 0 || c.state === 'denied'))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, after ? 1 : 4)

  return (
    <Frame
      title="空间清理"
      tools={
        <>
          <button type="button" className="gb" data-first onKeyDown={once} onClick={analyze}>重新分析</button>
          {after && <button type="button" className="gb" onClick={openRecords}>查看记录</button>}
          {/* With nothing ticked, or while the list is measured again, the button only looks disabled: a disabled button would drop the keyboard. */}
          <button type="button" className="gb pri" aria-disabled={!can || undefined} onClick={() => can && void ask()}>
            {chosen.length === 0 ? '清理' : refreshing ? '正在更新…' : onlyMoves ? action : <>清理 <Size bytes={bytes} /></>}
          </button>
        </>
      }
    >
      <div className="pic">
        <Dial total={result.total} arcs={arcs} {...figure} keys={possible > 0 ? [...keys, { tone: 'can', name: after ? '还可以清理' : '可以清理', text: sizeText(possible) }] : keys} />
      </div>
      <div className="col">
        {/* Kept together: they are about the same thing, and the lists need the room. */}
        <div className="calls">
          {cleanError && (
            <Call tone="bad" role="alert" action={<button type="button" className="gb plain sm" onClick={(e) => (void handOver(e.currentTarget), dismissError())}>知道了</button>}>
              <b>清理没有完成。</b>
              {cleanError}
              {note && <span className="more">{note}</span>}
            </Call>
          )}
          {cleaned && !cleaned.recorded && <Call tone="bad" role="alert">清理做完了，但记录没能写进去。</Call>}
          {failed.length > 0 && (
            <Call role="alert">
              <b>没能删干净：{failed.map((o) => `${CLEAN_META[o.id].title}（${o.failed} 处）`).join('、')}。</b>可能正在使用或没有权限，退出相关软件后再清一次。
            </Call>
          )}
          {/* One line for every reason the numbers are off. */}
          {(refused || slow || result.overlap) && (
            <Call action={refused && <button type="button" className="gb plain sm" onClick={openAccess}>授权…</button>}>
              {(refused || slow) && (
                <>
                  <b>{[refused && '有些位置没有权限读取', slow && '有些位置文件太多，没有读完'].filter(Boolean).join('；')}</b>，数字会偏小。
                </>
              )}
              {unread.length > 0 && `没能读取：${unread.map((i) => CLEAN_META[i.id].title).join('、')}。`}
              {result.overlap && '有些文件是共享同一份存储的副本，各类相加会大于实际占用。'}
            </Call>
          )}
          {note && !cleanError && <Call>{note}</Call>}
        </div>

        {after && (
          <div className="head" role="status">
            <h2>{freed > 0 ? <>腾出了 <em><Size bytes={freed} rise={0} /></em></> : moved > 0 ? `${moved} 个启动项移到了废纸篓` : '没有删掉任何内容'}</h2>
            {sub && <p>{sub}</p>}
          </div>
        )}
        {deleted.length > 0 && (
          <Group title="这次删掉的">
            {deleted.map((o) => (
              <Row key={o.id} slim lead={<Mark state={o.failed > 0 ? 'warn' : 'done'} />} title={CLEAN_META[o.id].title} right={o.moved ? <Amount value={String(o.moved)} unit="个" /> : amount(o.freed)} />
            ))}
          </Group>
        )}

        {(!after || cards.length > 0 || trashDenied || clean?.step === 'unlisted') && (
          <Group
            title={after ? '还可以清理' : '可以清理'}
            side={cards.length > 0 && chosen.length < cards.length && <button type="button" className="lnk" aria-disabled={refreshing || undefined} onClick={(e) => (void handOver(e.currentTarget), pickAll())}>全选</button>}
          >
            {cards.map((i) => {
              const { title, line, about } = CLEAN_META[i.id]
              const short = i.state === 'partial' ? '部分没有权限，实际更大' : i.state === 'timeout' ? '没读完，实际更大' : line
              return (
                <Row
                  key={i.id}
                  checked={picked.includes(i.id)}
                  onClick={() => toggle(i.id)}
                  hint={about}
                  lead={<span className="lead"><span className="cb" /></span>}
                  title={title}
                  line={short}
                  right={i.id === 'leftovers' ? <Amount value={String(i.count)} unit="个" /> : amount(i.bytes)}
                />
              )
            })}
            {trashDenied && (
              // The way to the permission is offered once on a page: in the line above the lists when there is one.
              <Row lead={<Tile icon="lock" />} title="废纸篓" line="没有权限读取，所以不知道有多大" right={!refused && <button type="button" className="gb plain sm" onClick={openAccess}>授权…</button>} />
            )}
            {clean?.step === 'unlisted' ? (
              <Row lead={<Mark state="warn" />} title={<span role="alert">没能看有什么可以清理</span>} line={clean.message} right={<button type="button" className="gb plain sm" onClick={reloadClean}>重新查看</button>} />
            ) : !listed ? (
              <Row lead={<Mark state="now" />} title={<span role="status">正在看有什么可以清理…</span>} />
            ) : (
              cards.length === 0 && !trashDenied && <Row lead={<Mark state="done" />} title="现在没有可以清理的" line={lastClean ? `上次清理：${dayText(lastClean.at)}，删掉 ${sizeText(lastClean.freed)}` : '缓存和日志会慢慢再长出来，过段时间再看'} />
            )}
          </Group>
        )}

        {big.length > 0 && (
          <Group big title="占得多，点开看看" side={<span className="cap">iSweep 不会自动删</span>}>
            {big.map((c) =>
              c.parts.length > 0 ? (
                <Row key={c.id} chev name={c.id} onClick={() => open(c.id)} label={`${META[c.id].title}，${sizeText(c.bytes)}，查看里面什么最大`} lead={<Tile icon={c.id} />} title={META[c.id].title} line={about(c)} right={amount(c.bytes)} />
              ) : (
                <Row key={c.id} lead={<Tile icon={c.id} />} title={META[c.id].title} line={about(c)} right={c.state === 'denied' ? <span className="sz mut">—</span> : amount(c.bytes)} />
              ),
            )}
          </Group>
        )}
      </div>

      {/* One sheet whose contents change, so the window does not flash between the steps. */}
      {sheet && (
        <Sheet
          alert={sheet === 'measuring'}
          busy={sheet === 'measuring'}
          title={sheet === 'measuring' ? '正在重新量一遍…' : onlyMoves ? '移到废纸篓？' : `删除这 ${chosen.length} 项？`}
          note={
            // The same element in both steps, so a screen reader hears the question arrive.
            <span role="status">
              {sheet === 'measuring' ? '确认之前按现在的内容重新算。' : onlyMoves ? '启动项配置移到废纸篓，清空废纸篓前可以自己放回。' : `共 ${sizeText(bytes)}。只删现在列出的这些，删除后不能恢复。`}
            </span>
          }
          onClose={cancel}
          actions={
            <>
              {/* Measuring a big cache can take a while; there has to be a way out other than Escape. */}
              <button type="button" className="gb plain" autoFocus onClick={cancel}>取消</button>
              {/* Asked for by the person, so it is not drawn as a warning; and never the button Return presses. */}
              {sheet === 'ask' && (
                <button
                  type="button"
                  className="gb plain"
                  onClick={() => {
                    // A click that was already on its way when the question appeared is not an answer to it.
                    if (Date.now() - asked.current < 400) return
                    setAsking('no')
                    start()
                  }}
                >
                  {onlyMoves ? action : `删除 ${sizeText(bytes)}`}
                </button>
              )}
            </>
          }
        >
          {sheet === 'ask' && (
            <>
              <div className="list">
                {chosen.map((i) => (
                  <div key={i.id} className="row">
                    <span className="tx">
                      <b>{CLEAN_META[i.id].title}</b>
                      <small>{i.id === 'leftovers' ? CLEAN_META[i.id].about : `${i.count} 个文件或文件夹。${CLEAN_META[i.id].about}`}</small>
                    </span>
                    {i.id === 'leftovers' ? <Amount value={String(i.count)} unit="个" /> : amount(i.bytes)}
                  </div>
                ))}
              </div>
          {picked.includes('leftovers') && (
            <div className="files">
              {chosen.find((i) => i.id === 'leftovers')?.startup?.map((f) => (
                <span key={f.file}>
                  <b>{f.name}</b> {f.file}
                </span>
              ))}
            </div>
          )}
          {(chosen.some((i) => i.state === 'partial' || i.state === 'timeout') || (!onlyMoves && picked.includes('leftovers'))) && (
            <p className="cap">
              {chosen.some((i) => i.state === 'partial' || i.state === 'timeout') && '有些内容没读全，实际删掉的可能比这里写的多。'}
              {!onlyMoves && picked.includes('leftovers') && '启动项配置只移到废纸篓，清空废纸篓前可以自己放回。'}
            </p>
          )}
            </>
          )}
        </Sheet>
      )}
    </Frame>
  )
}

/** One category opened up: where it stands in the ring, and what in it is biggest. iSweep deletes nothing here. */
function Detail({ category, used, total, back }: { category: Category; used: number; total: number; back: () => void }) {
  const { id } = category
  const parts = [...category.parts].filter((p) => p.bytes > 0 || p.state === 'denied').sort((a, b) => b.bytes - a.bytes)
  const top = parts.slice(0, 7)
  const rest = parts.slice(7)
  // Without any simulators there is no folder to show.
  const place = id !== 'dev' || category.parts.some((p) => p.name === '模拟器数据' && p.bytes > 0) ? PLACE[id] : undefined
  return (
    <Frame title={META[id].title} back={back} tools={place && <button type="button" className="gb" onClick={() => void window.isweep.show(place)}>{id === 'dev' ? '在访达中显示模拟器' : '在访达中显示'}</button>}>
      <div className="pic">
        <Dial
          total={total}
          arcs={[{ tone: 'lead', bytes: category.bytes }, { tone: 'rest', bytes: Math.max(0, used - category.bytes), faint: true }]}
          cap={META[id].title}
          bytes={category.bytes}
          note={share(category.bytes, used)}
          keys={[{ tone: 'lead', name: META[id].title, text: sizeText(category.bytes) }, { tone: 'other', name: '其余', text: sizeText(Math.max(0, used - category.bytes)) }]}
        />
      </div>
      <div className="col">
        <div className="head">
          <h2>{parts.length} {id === 'apps' ? '个应用' : '项'}</h2>
          <p>{DRILL[id]}</p>
        </div>
        <div className="list">
          {top.map((p, i) => (
            // The same app can be in both Applications folders.
            <Row key={`${i} ${p.name}`} slim lead={<Tile icon={id} />} title={p.name} line={p.state === 'denied' ? '没有权限读取' : p.state === 'timeout' ? '没读完，实际更大' : p.state === 'partial' ? '部分没有权限，实际更大' : undefined} right={p.state === 'denied' ? <span className="sz mut">—</span> : amount(p.bytes)} />
          ))}
          {rest.length > 0 && <Row slim lead={<Tile icon="other" />} title={`另外 ${rest.length} ${id === 'apps' ? '个应用' : '项'}`} right={amount(sum(rest))} />}
        </div>
      </div>
    </Frame>
  )
}
