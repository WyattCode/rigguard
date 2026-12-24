import React, { useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, RotateCcw, Undo2 } from 'lucide-react';
import type { MetricPoint, SnapshotRecord } from '../../electron/engine/types';
import type { TurnedOff } from '../lib/turnedOff';
import { TurnedOffList } from '../components/TurnedOffList';
import { describeItems } from '../lib/turnedOff';
import { Empty } from '../components/ui';

interface Props {
  turnedOff: TurnedOff[];
  onRecover: (entry: TurnedOff) => void;
  snapshots: SnapshotRecord[];
  history: MetricPoint[];
  onResetHistory: () => void;
  rollingBackId: string | null;
  onRollback: (snapshotId: string, actionIds?: string[]) => void;
}

export const RollbackPage: React.FC<Props> = ({ turnedOff, onRecover, snapshots, history, rollingBackId, onRollback, onResetHistory }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const first = history[0];
  const last = history[history.length - 1];

  return (
    <div className="tg two-col">
      <div className="col">
        <TurnedOffList entries={turnedOff} busy={rollingBackId !== null} onRecover={onRecover} />
        {first && last && (
          <section className="tile">
            <div>
              <h2>前后对比</h2>
              {history.length > 1 && <p className="sm mut">{new Date(first.t).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}至今</p>}
            </div>
            <ul className="list">
              {(
                [
                  ['开机启动项', first.startupOn, last.startupOn, '项'],
                  ['运行中的进程', first.processCount, last.processCount, '个'],
                  ['可用内存', first.freeRamGb, last.freeRamGb, 'GB'],
                  ['C 盘剩余', Math.round(first.cFreeGb), Math.round(last.cFreeGb), 'GB']
                ] as const
              ).map(([label, before, now, unit]) => (
                <li key={label}>
                  <span className="grow">{label}</span>
                  <span className="num mut">{before}</span>
                  <span className="mut">→</span>
                  <b className="num">
                    {now} {unit}
                  </b>
                </li>
              ))}
            </ul>
            <button className="btn plain self-start" onClick={onResetHistory}>
              重新记录
            </button>
          </section>
        )}
      </div>

      <section className="tile">
        <div>
          <h2>历史记录</h2>
        </div>
        {snapshots.length === 0 ? (
          <Empty icon={<RotateCcw />} title="还没有记录" />
        ) : (
          <div>
            {snapshots.map((snap) => {
              const reversible = snap.items.filter((i) => i.reversible && !i.restored);
              const open = expandedId === snap.id;
              const busy = rollingBackId === snap.id;
              return (
                <div key={snap.id} className="rec">
                  <button className="rh" onClick={() => setExpandedId(open ? null : snap.id)} aria-expanded={open}>
                    {open ? <ChevronDown /> : <ChevronRight />}
                    <span className="grow">
                      <b>{describeItems(snap.items.filter((i) => !i.failed)) || (snap.items.every((i) => i.failed) ? '没有改成' : snap.summary)}</b>
                      <br />
                      <span className="sm mut">
                        {new Date(snap.timestamp).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} · {snap.restored ? `${snap.items.length} 项` : reversible.length > 0 ? `${reversible.length} 项可撤销` : '不能撤销'}
                      </span>
                    </span>
                    {snap.restored && <span className="tag ok">已撤销</span>}
                  </button>
                  {open && (
                    <ul>
                      {snap.items.map((it) => (
                        <li key={it.actionId}>
                          <span className="grow">
                            {it.title}
                            {it.failed && <span className="tag warn ml-2">没有改成</span>}
                            {/* "Restore it on the history page" says nothing on the history page. */}
                            {it.rollbackHint && !it.rollbackHint.startsWith('可在「更改记录」') && (
                              <>
                                <br />
                                <span className="sm mut">{it.rollbackHint}</span>
                              </>
                            )}
                          </span>
                          {it.reversible && (snap.restored || it.restored) ? (
                            <span className="tag ok">已恢复</span>
                          ) : it.reversible ? (
                            <button className="btn" onClick={() => onRollback(snap.id, [it.actionId])} disabled={rollingBackId !== null}>
                              只撤销这项
                            </button>
                          ) : (
                            <span className="tag">不能撤销</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {reversible.length > 0 && !snap.restored && (
                    <div className="pl-[27px]">
                      <button className="btn" onClick={() => onRollback(snap.id)} disabled={rollingBackId !== null}>
                        {busy ? <LoaderCircle className="spin" /> : <Undo2 />}
                        {busy ? '撤销中…' : '撤销这次改动'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
