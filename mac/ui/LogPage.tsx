import { useState } from 'react'
import type { Change, Entry } from '../shared/types'
import { CLEAN_META } from './CleanPage'
import { sizeText } from './format'
import { Rows, Sheet } from './Sheet'

export type Log = { step: 'loading' } | { step: 'done'; entries: Entry[] } | { step: 'failed'; message: string }

function when(at: number): string {
  const d = new Date(at)
  const day = d.toDateString() === new Date().toDateString() ? '今天' : `${d.getMonth() + 1} 月 ${d.getDate()} 日`
  return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function LogPage({ log, reload, restore }: { log: Log; reload: () => void; restore: (id: string) => Promise<Change> }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Change | null>(null)
  if (log.step === 'loading') return <div className="empty" role="status">正在读取记录…</div>
  if (log.step === 'failed')
    return (
      <div className="empty" role="alert">
        <strong>记录读不出来</strong>
        <span className="mut">在修好之前，iSweep 不会做新的改动。{log.message}</span>
        <button type="button" className="quiet" onClick={reload}>重试</button>
      </div>
    )

  const run = async (id: string) => {
    setBusy(true)
    try {
      setResult(await restore(id))
    } catch (e) {
      setResult({ name: '', ok: false, message: e instanceof Error ? e.message : String(e) })
    }
    setBusy(false)
    reload()
  }

  return (
    <>
      <div className="head">
        <div>
          <h1>记录</h1>
          <div className="mut lead">关过的后台项在这里恢复。删掉的文件不能恢复。</div>
        </div>
      </div>
      {log.entries.length === 0 && <div className="empty mut">还没有改动过任何东西</div>}
      {log.entries.map((e) => (
        <div key={e.id} className="entry">
          <div className="mut when">{when(e.at)}</div>
          {e.kind === 'close' ? (
            <>
              <div className="what">
                <strong>{e.status === 'failed' ? '没能关闭' : '关闭'} {e.name}</strong>
                {e.label !== e.name && <span className="mut">{e.label}</span>}
              </div>
              {e.status === 'closed' || e.status === 'pending' ? (
                <>
                  {e.status === 'pending' && <span className="bad">结果未确认</span>}
                  <button type="button" className="primary small" disabled={busy} onClick={() => void run(e.id)}>恢复</button>
                </>
              ) : (
                <span className="mut">{e.status === 'restored' ? '已恢复' : '当时没有生效'}</span>
              )}
            </>
          ) : (
            <CleanEntry entry={e} />
          )}
        </div>
      ))}
      {result && (
        <Sheet
          title={result.ok ? '已恢复' : '没有恢复'}
          onClose={() => setResult(null)}
          actions={<button type="button" className="primary wide" autoFocus onClick={() => setResult(null)}>完成</button>}
        >
          <Rows rows={[{ name: result.name || '这一项', detail: result.message, value: result.ok ? '已恢复' : '没有恢复', bad: !result.ok }]} />
        </Sheet>
      )}
    </>
  )
}

function CleanEntry({ entry }: { entry: Extract<Entry, { kind: 'clean' }> }) {
  const { outcomes, unfinished } = entry
  const freed = outcomes.reduce((n, o) => n + o.freed, 0)
  const failed = outcomes.reduce((n, o) => n + o.failed, 0)
  const files = (unfinished ? entry.files : outcomes.flatMap((o) => o.files ?? [])) ?? []
  const moved = outcomes.some((o) => o.moved)
  // Start-up files are moved, not deleted; the rest is deleted.
  const deleted = outcomes.filter((o) => !o.moved)
  const what = deleted.map((o) => CLEAN_META[o.id]?.title ?? o.id).join('、')
  return (
    <>
      <div className="what">
        <strong>{unfinished ? '清理没有正常结束' : freed > 0 ? `清理删掉了 ${sizeText(freed)}` : moved ? '把残留启动项移到了废纸篓' : '清理没有删掉任何内容'}</strong>
        {(unfinished || what || failed > 0) && (
          <span className={failed > 0 || unfinished ? 'bad' : 'mut'}>
            {unfinished ? '删了多少不确定' : `${what}${failed > 0 ? `${what ? '。' : ''}有 ${failed} 处没处理成` : ''}`}
          </span>
        )}
        {files.length > 0 && (
          <span className="mut wrap">
            {unfinished ? '当时打算移到废纸篓的启动项配置：' : '启动项配置移到了废纸篓，原来在：'}
            {files.join('、')}
          </span>
        )}
      </div>
      {/* Deleted files are gone. Moved ones can be put back only until the Trash is emptied, which is not known here. */}
      <span className="mut">{unfinished ? '请自己核对' : freed > 0 ? '删掉的不能恢复' : moved ? '清空废纸篓前可以放回' : ''}</span>
    </>
  )
}
