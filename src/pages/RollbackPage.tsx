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

type Change = SnapshotRecord['items'][number];
/** Still worth undoing. A block that failed may have done half its work; any other failed change left nothing behind. */
const canUndo = (i: Change) => i.reversible && !i.restored && (!i.failed || i.kind === 'seal_target');

/** Says what became of every change, so the numbers add up to what the title lists. */
function undoNote(snap: SnapshotRecord): string {
  const failed = snap.items.filter((i) => i.failed && !i.restored).length;
  const restored = snap.items.filter((i) => i.restored).length;
  const can = snap.items.filter((i) => i.reversible && !i.restored && !i.failed).length;
  const cannot = snap.items.filter((i) => !i.reversible && !i.failed).length;
  if (failed === snap.items.length) return ''; // the title already says so
  if (can === snap.items.length) return '可以撤销';
  if (cannot === snap.items.length) return '不能撤销';
  return [can > 0 && `${can} 项可以撤销`, restored > 0 && `${restored} 项已恢复`, failed > 0 && `${failed} 项没有改成`, cannot > 0 && `${cannot} 项不能撤销`].filter(Boolean).join('，');
}

export const RollbackPage: React.FC<Props> = ({ turnedOff, onRecover, snapshots, history, rollingBackId, onRollback, onResetHistory }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const first = history[0];
  const last = history[history.length - 1];

  return (
    <div className="tg two-col">
      <div className="col">
        <TurnedOffList entries={turnedOff} busy={rollingBackId !== null} onRecover={onRecover} />
        {first && last && history.length > 1 && (
          <section className="tile foot">
            <div className="grow">
              <h3>
                开机启动项（含后台服务）{first.startupOn === last.startupOn ? `没有变化，${last.startupOn} 项` : `从 ${first.startupOn} 项变成 ${last.startupOn} 项`}
              </h3>
              <p className="sm mut">{new Date(first.t).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}至今</p>
            </div>
            <button className="btn" onClick={onResetHistory}>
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
              const reversible = snap.items.filter(canUndo);
              const open = expandedId === snap.id;
              const busy = rollingBackId === snap.id;
              return (
                <div key={snap.id} className="rec">
                  <div className="row wrap">
                    <button className="rh grow" onClick={() => setExpandedId(open ? null : snap.id)} aria-expanded={open}>
                      {open ? <ChevronDown /> : <ChevronRight />}
                      <span className="grow">
                        <b>{describeItems(snap.items.filter((i) => !i.failed)) || (snap.items.every((i) => i.failed) ? '没有改成' : snap.summary)}</b>
                        <br />
                        <span className="sm mut">
                          {new Date(snap.timestamp).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                          {!snap.restored && undoNote(snap) && ` · ${undoNote(snap)}`}
                        </span>
                      </span>
                    </button>
                    {snap.restored && <span className="tag ok">已撤销</span>}
                    {reversible.length > 0 && !snap.restored && (
                      <button className="btn" onClick={() => onRollback(snap.id)} disabled={rollingBackId !== null}>
                        {busy ? <LoaderCircle className="spin" /> : <Undo2 />}
                        {busy ? '撤销中…' : '撤销'}
                      </button>
                    )}
                  </div>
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
                          ) : canUndo(it) ? (
                            <button className="btn" onClick={() => onRollback(snap.id, [it.actionId])} disabled={rollingBackId !== null}>
                              只撤销这项
                            </button>
                          ) : (
                            !it.failed && <span className="tag">不能撤销</span>
                          )}
                        </li>
                      ))}
                    </ul>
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
