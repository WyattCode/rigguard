import { useRef, useState, type MutableRefObject } from 'react'
import type { CleanId, CleanItem, CleanOutcome, Disk } from '../shared/types'
import { size, sizeText } from './format'
import { Icon } from './Icon'
import { Rows, Sheet } from './Sheet'

export const CLEAN_META: Record<CleanId, { title: string; about: string; tone: number }> = {
  logs: { title: '崩溃记录和过期日志', about: '崩溃报告，和两周没写过的日志', tone: 2 },
  browser: { title: '浏览器缓存', about: '不含 Cookie、密码和历史记录。浏览器开着时可能清不完', tone: 1 },
  devcache: { title: '开发工具缓存', about: '下次安装或构建时重新下载、生成', tone: 4 },
  simulators: { title: '不可用的模拟器', about: '系统版本已经没有了。里面的应用数据会一起删除', tone: 3 },
  leftovers: { title: '卸载残留的启动项', about: '程序已经不在。移到废纸篓，几乎不占空间', tone: 5 },
  trash: { title: '废纸篓', about: '清空后无法找回', tone: 5 },
}

export type Clean =
  | { step: 'loading' }
  | { step: 'ready'; items: CleanItem[]; picked: CleanId[]; /** Being measured again; what is shown may be a little old. */ refreshing: boolean }
  | { step: 'working'; items: CleanItem[]; picked: CleanId[] }
  | { step: 'done'; outcomes: CleanOutcome[]; recorded: boolean; before: Disk; after: Disk }
  | { step: 'failed'; message: string }

interface Props {
  clean: Clean
  toggle: (id: CleanId) => void
  /** Measures again; resolves true when fresh numbers are on screen and something is still ticked. */
  recheck: () => Promise<boolean>
  start: () => void
  reload: () => void
  openRecords: () => void
  openAccess: () => void
  /** Kept true while a question about deleting is on screen. */
  confirming: MutableRefObject<boolean>
  /** Called when such a question is turned down, or never came up. */
  afterConfirm: () => void
}

export function CleanPage({ clean, toggle, recheck, start, reload, openRecords, openAccess, confirming, afterConfirm }: Props) {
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
  if (clean.step === 'loading') return <div className="empty" role="status">正在看有什么可以清理…</div>
  if (clean.step === 'failed')
    return (
      <div className="empty" role="alert">
        <strong>没有完成</strong>
        <span className="mut">{clean.message}</span>
        <button type="button" className="quiet" onClick={reload}>重新查看</button>
      </div>
    )
  if (clean.step === 'done') return <Done {...clean} reload={reload} openRecords={openRecords} />

  const { items, picked } = clean
  const refreshing = clean.step === 'ready' && clean.refreshing
  const chosen = items.filter((i) => picked.includes(i.id))
  const bytes = chosen.reduce((n, i) => n + i.bytes, 0)
  const possible = items.filter((i) => i.id !== 'leftovers').reduce((n, i) => n + i.bytes, 0)
  const onlyMoves = chosen.length > 0 && chosen.every((i) => i.id === 'leftovers')
  const action = onlyMoves ? '移到废纸篓' : `清理 ${sizeText(bytes)}`
  // Only what can be ticked gets a card. The rest is one line, so it does not fill the page.
  const cards = items.filter((i) => i.state !== 'denied' && i.count > 0)
  const locked = items.filter((i) => i.state === 'denied' && i.id === 'trash')
  const unread = items.filter((i) => i.state === 'denied' && i.id !== 'trash')
  const nothing = items.filter((i) => i.state !== 'denied' && i.count === 0 && (i.state !== 'absent' || (i.id !== 'devcache' && i.id !== 'simulators')))
  const names = (list: CleanItem[]) => list.map((i) => CLEAN_META[i.id].title).join('、')
  const sheet = clean.step === 'working' ? 'working' : asking === 'measuring' ? 'measuring' : asking === 'ask' && chosen.length > 0 ? 'ask' : null
  const title = onlyMoves ? `已选 ${chosen[0].count} 个启动项` : chosen.length ? `已选 ${sizeText(bytes)}` : possible > 0 ? `最多能腾出 ${sizeText(possible)}` : '现在没有可清理的'
  return (
    <>
      <div className="head">
        <div>
          <h1>{title}</h1>
          <div className="mut lead">
            {chosen.length > 0 && possible > bytes ? `全部勾上最多 ${sizeText(possible)}。` : chosen.length === 0 && possible > 0 ? '勾选要删的内容。' : ''}
            删除后不能恢复。还能用的模拟器、软件本体和个人文件不在清理范围。
          </div>
        </div>
        <button type="button" className="quiet" disabled={refreshing} onClick={reload}>{refreshing ? '正在更新…' : '重新查看'}</button>
      </div>
      <div className="grid">
        {cards.map((item) => (
          <CleanCard key={item.id} item={item} on={picked.includes(item.id)} toggle={toggle} />
        ))}
        {locked.map((item) => (
          <div key={item.id} className="pick locked" style={{ ['--dot' as string]: `var(--c${CLEAN_META[item.id].tone})` }}>
            <span className="top">
              <span className="icon"><Icon name={item.id} size={32} /></span>
              <button type="button" className="quiet" onClick={openAccess}>去授权</button>
            </span>
            <span className="none">读不到</span>
            <strong>{CLEAN_META[item.id].title}</strong>
            <span className="mut about">需要“完全磁盘访问权限”。授权后退出并重新打开 iSweep。</span>
          </div>
        ))}
      </div>
      {(nothing.length > 0 || unread.length > 0) && (
        <div className="leftout">
          {nothing.length > 0 && <span>没有可清理的：{names(nothing)}</span>}
          {unread.length > 0 && <span>没能读取：{names(unread)}</span>}
        </div>
      )}
      <div className="bar">
        <strong>{chosen.length ? `已选 ${chosen.length} 项` : '还没有选'}</strong>
        {/* While the list is measured again the button only looks disabled: a disabled button would drop the keyboard. */}
        <button type="button" className="primary" disabled={!chosen.length} aria-disabled={refreshing || undefined} onClick={() => !refreshing && void ask()}>{refreshing && chosen.length ? '正在更新…' : action}</button>
      </div>
      {/* One sheet whose contents change, so the window does not flash between the steps. */}
      {sheet && (
        <Sheet
          title={sheet === 'working' ? '正在清理…' : sheet === 'measuring' ? '正在重新量一遍…' : onlyMoves ? '移到废纸篓？' : `删除这 ${chosen.length} 项？`}
          onClose={sheet === 'working' ? undefined : cancel}
          actions={
            sheet === 'working' ? undefined : sheet === 'measuring' ? (
              // The same two places as in the question, so 取消 never turns into the button that deletes.
              <>
                <button type="button" className="quiet wide" onClick={cancel}>取消</button>
                <button type="button" className="primary wide" disabled>{action}</button>
              </>
            ) : (
              <span className="pair">
                <button type="button" className="quiet wide" autoFocus onClick={cancel}>取消</button>
                <button
                  type="button"
                  className="primary wide"
                  onClick={() => {
                    // A click that was already on its way when the question appeared is not an answer to it.
                    if (Date.now() - asked.current < 400) return
                    setAsking('no')
                    start()
                  }}
                >
                  {action}
                </button>
              </span>
            )
          }
        >
          {sheet === 'working' && <p className="mut">文件多时需要一两分钟，请不要退出。</p>}
          {sheet === 'measuring' && <p className="mut">确认之前按现在的内容重新算。</p>}
          {sheet === 'ask' && (
            <>
              <Rows
                rows={chosen.map((i) => ({
                  name: CLEAN_META[i.id].title,
                  detail: i.id === 'leftovers' ? undefined : `${i.count} 个文件或文件夹`,
                  value: i.id === 'leftovers' ? `${i.count} 个` : sizeText(i.bytes),
                }))}
              />
              {picked.includes('leftovers') && (
                <div className="files">
                  <span>将移到废纸篓的启动项配置：</span>
                  {chosen.find((i) => i.id === 'leftovers')?.startup?.map((f) => (
                    <span key={f.file}>
                      <strong>{f.name}</strong> {f.file}
                    </span>
                  ))}
                </div>
              )}
              <p className="mut">
                {!onlyMoves && '只删现在列出的这些，删除后不能恢复。'}
                {chosen.some((i) => i.state === 'partial' || i.state === 'timeout') && '有些内容没读全，实际删掉的可能比这里写的多。'}
                {picked.includes('simulators') && '模拟器里的应用数据会一起删除。'}
                {picked.includes('leftovers') && '启动项配置移到废纸篓，清空废纸篓前可以自己放回。'}
              </p>
            </>
          )}
        </Sheet>
      )}
    </>
  )
}

function CleanCard({ item, on, toggle }: { item: CleanItem; on: boolean; toggle: (id: CleanId) => void }) {
  const { title, about, tone } = CLEAN_META[item.id]
  const shown = size(item.bytes)
  return (
    <button type="button" role="checkbox" aria-checked={on} className={on ? 'pick on' : 'pick'} style={{ ['--dot' as string]: `var(--c${tone})` }} onClick={() => toggle(item.id)}>
      <span className="top">
        <span className="icon"><Icon name={item.id} size={32} /></span>
        <span className="tick" aria-hidden>{on && <Icon name="check" size={18} />}</span>
      </span>
      <span className="num value">
        {item.id === 'leftovers' ? item.count : shown.value}
        <small> {item.id === 'leftovers' ? '个' : shown.unit}</small>
      </span>
      <strong>{title}</strong>
      <span className="mut about">
        {about}
        {item.state === 'partial' && ' · 部分没有权限'}
        {item.state === 'timeout' && ' · 没读完，实际更大'}
      </span>
    </button>
  )
}

function Done({ outcomes, recorded, before, after, reload, openRecords }: { outcomes: CleanOutcome[]; recorded: boolean; before: Disk; after: Disk; reload: () => void; openRecords: () => void }) {
  const freed = outcomes.reduce((n, o) => n + o.freed, 0)
  const failed = outcomes.filter((o) => o.failed > 0)
  const moved = outcomes.reduce((n, o) => n + (o.moved ?? 0), 0)
  const files = outcomes.flatMap((o) => o.files ?? [])
  const shown = size(freed)
  return (
    <div className="done">
      <div className="mut" style={{ fontSize: 22 }}>清理完成，删掉了</div>
      <div className="num huge">
        {shown.value}
        <small> {shown.unit}</small>
      </div>
      <div className="change">
        <div>
          <div className="mut">之前可用</div>
          <div className="num" style={{ color: 'var(--mut)' }}>{sizeText(before.free)}</div>
        </div>
        <span aria-hidden className="mut">→</span>
        <div>
          <div className="mut">现在可用</div>
          <div className="num">{sizeText(after.free)}</div>
        </div>
      </div>
      {after.free - before.free < freed / 2 && <p className="mut">本地快照等原因，可用空间可能过一会儿才变化。</p>}
      {moved > 0 && (
        <div className="files">
          <span>{moved} 个启动项配置移到了废纸篓，原来的位置：</span>
          {files.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
      )}
      {!recorded && <p className="bad" role="alert">清理做完了，但记录没能写进去。</p>}
      {failed.length > 0 && (
        <p className="bad" role="alert">
          没能删干净：{failed.map((o) => `${CLEAN_META[o.id].title}（${o.failed} 处）`).join('、')}。可能正在使用或没有权限。
        </p>
      )}
      <div className="actions">
        <button type="button" className="quiet tall" onClick={openRecords}>查看记录</button>
        <button type="button" className="primary" onClick={reload}>完成</button>
      </div>
    </div>
  )
}
