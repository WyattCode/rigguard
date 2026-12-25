import React, { useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, RotateCcw, Undo2 } from 'lucide-react';
import type { ActionItem, MetricPoint, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import type { TurnedOff } from '../lib/turnedOff';
import { TurnedOffList } from '../components/TurnedOffList';
import { describeItems, onAgain, titleOf } from '../lib/turnedOff';
import { Empty } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  turnedOff: TurnedOff[];
  onRecover: (entry: TurnedOff) => void;
  onKeep: (entry: TurnedOff) => void;
  snapshots: SnapshotRecord[];
  history: MetricPoint[];
  onResetHistory: () => void;
  rollingBackId: string | null;
  onRollback: (snapshotId: string, actionIds?: string[]) => void;
}

type Change = SnapshotRecord['items'][number];
/** Still worth undoing. A block that failed may have done half its work; any other failed change left nothing behind. */
const canUndo = (i: Change, report: SystemScanReport | null) => i.reversible && !i.restored && (!i.failed || i.kind === 'seal_target') && !onAgain(i, report);

/** Says what became of every change, so the numbers add up to what the title lists. */
function undoNote(snap: SnapshotRecord, report: SystemScanReport | null): string {
  const failed = snap.items.filter((i) => i.failed && !i.restored).length;
  const restored = snap.items.filter((i) => i.restored).length;
  const back = snap.items.filter((i) => onAgain(i, report)).length;
  const can = snap.items.filter((i) => i.reversible && !i.restored && !i.failed).length - back;
  const cannot = snap.items.filter((i) => !i.reversible && !i.failed).length;
  if (failed === snap.items.length) return ''; // the title already says so
  if (back === snap.items.length) return '又打开了';
  if (can === snap.items.length) return '可以撤销';
  if (cannot === snap.items.length) return '不能撤销';
  return [can > 0 && `${can} 项可以撤销`, back > 0 && `${back} 项又打开了`, restored > 0 && `${restored} 项已恢复`, failed > 0 && `${failed} 项没有改成`, cannot > 0 && `${cannot} 项不能撤销`].filter(Boolean).join('，');
}

export const RollbackPage: React.FC<Props> = ({ report, selectedActions, onToggleAction, turnedOff, onRecover, onKeep, snapshots, history, rollingBackId, onRollback, onResetHistory }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Only readings that counted the same things can be compared.
  const last = history[history.length - 1];
  const alike = history.filter((p) => last?.countedAs !== undefined && p.countedAs === last.countedAs);
  const first = alike[0];

  return (
    <div className="tg two-col">
      <div className="col">
        <TurnedOffList entries={turnedOff} busy={rollingBackId !== null} onRecover={onRecover} onKeep={onKeep} selectedActions={selectedActions} onToggleAction={onToggleAction} />
        {first && last && alike.length > 1 && (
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
              const reversible = snap.items.filter((i) => canUndo(i, report));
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
                          {!snap.restored && undoNote(snap, report) && ` · ${undoNote(snap, report)}`}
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
                            {titleOf(it)}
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
                          ) : onAgain(it, report) ? (
                            <span className="tag warn">又打开了</span>
                          ) : canUndo(it, report) ? (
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
