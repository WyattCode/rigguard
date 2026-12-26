import React, { useState } from 'react';
import { FolderOpen, LoaderCircle, Undo2 } from 'lucide-react';
import type { ActionItem, MetricPoint, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import type { TurnedOff } from '../lib/turnedOff';
import { backOnSection, ClosedList } from '../components/TurnedOffList';
import { describeItems, onAgain, titleOf } from '../lib/turnedOff';
import { Top } from '../components/Top';
import { Cols, Row, Section } from '../components/ui';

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
  const [all, setAll] = useState(false);
  // Only readings that counted the same things can be compared.
  const last = history[history.length - 1];
  const alike = history.filter((p) => last?.countedAs !== undefined && p.countedAs === last.countedAs);
  const first = alike[0];

  const closed = turnedOff.filter((e) => !e.backOn);
  const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

  const record = (snap: SnapshotRecord) => {
    const reversible = snap.items.filter((i) => canUndo(i, report));
    const busy = rollingBackId === snap.id;
    const title = describeItems(snap.items.filter((i) => !i.failed)) || (snap.items.every((i) => i.failed) ? '没有改成' : snap.summary);
    const note = snap.restored ? '' : undoNote(snap, report);
    return (
      <Row
        key={snap.id}
        wrap
        name={title}
        label={title}
        sub={`${time(snap.timestamp)}${note ? `，${note}` : ''}`}
        control={
          snap.restored ? (
            <span className="tag ok">已撤销</span>
          ) : (
            reversible.length > 0 && (
              <button className="btn" onClick={() => onRollback(snap.id)} disabled={rollingBackId !== null} aria-label={`撤销 ${title}`}>
                {busy ? <LoaderCircle className="spin" /> : <Undo2 />}
                {busy ? '撤销中…' : '撤销'}
              </button>
            )
          )
        }
      >
        <ul>
          {snap.items.map((it) => (
            <li key={it.actionId}>
              <div className="t2">
                <p>{titleOf(it)}</p>
                {/* "Restore it on the history page" says nothing on the history page. */}
                {it.rollbackHint && !it.rollbackHint.startsWith('可在「更改记录」') && <p className="mut">{it.rollbackHint}</p>}
              </div>
              {it.failed && <span className="tag warn">没有改成</span>}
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
      </Row>
    );
  };

  return (
    <>
      <Top
        title={closed.length > 0 ? `关掉了 ${closed.length} 项` : '没有关掉的项目'}
        sub={closed.length > 0 ? '哪个软件不正常，就在这里恢复它。' : 'iGuard 关掉的程序会列在这里，可以恢复。'}
        gauge={{ value: String(closed.length), unit: '项', share: closed.length > 0 ? 1 : 0, label: '已关闭' }}
        actions={
          <button className="btn big" onClick={() => window.iguard.openSnapshotsDir()}>
            <FolderOpen />
            打开备份文件夹
          </button>
        }
      />
      <Cols
        left={[
          backOnSection({ entries: turnedOff, onKeep, selectedActions, onToggleAction }),
          closed.length > 0 && <ClosedList key="closed" entries={closed} busy={rollingBackId !== null} onRecover={onRecover} />,
          first && last && alike.length > 1 && (
            <Section key="count" title="开机启动项数量" note="含后台服务">
              <Row
                name={first.startupOn === last.startupOn ? `没有变化，${last.startupOn} 项` : `从 ${first.startupOn} 项变成 ${last.startupOn} 项`}
                sub={`${new Date(first.t).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}至今`}
                control={
                  <button className="btn" onClick={onResetHistory}>
                    重新记录
                  </button>
                }
              />
            </Section>
          )
        ]}
        right={[
          <Section
            key="records"
            title="历史记录"
            note={snapshots.length > 0 ? `${snapshots.length} 次` : ''}
            after={
              snapshots.length > 10 && (
                <div className="foot">
                  <button className="btn" onClick={() => setAll((v) => !v)} aria-expanded={all}>
                    {all ? '只看最近 10 次' : `查看全部 ${snapshots.length} 次`}
                  </button>
                </div>
              )
            }
          >
            {snapshots.length === 0 ? <Row name="还没有记录" /> : snapshots.slice(0, all ? undefined : 10).map(record)}
          </Section>
        ]}
      />
    </>
  );
};
