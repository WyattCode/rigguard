import React, { useState } from 'react';
import { LoaderCircle, Undo2 } from 'lucide-react';
import type { ActionItem, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import type { TurnedOff } from '../lib/turnedOff';
import { backOnSection, ClosedList } from '../components/TurnedOffList';
import { describeItems, onAgain, titleOf } from '../lib/turnedOff';
import { Head } from '../components/Head';
import { Row, Section } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  turnedOff: TurnedOff[];
  onRecover: (entry: TurnedOff) => void;
  onKeep: (entry: TurnedOff) => void;
  snapshots: SnapshotRecord[];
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
  // The title already says it failed; a block that failed half way still has something to undo.
  if (failed === snap.items.length) return snap.items.some((i) => canUndo(i, report)) ? '可撤销' : '';
  if (back === snap.items.length) return '已重新开启';
  if (can === snap.items.length) return '可撤销';
  if (cannot === snap.items.length) return '不可撤销';
  return [can > 0 && `${can} 项可撤销`, back > 0 && `${back} 项已重新开启`, restored > 0 && `${restored} 项已恢复`, failed > 0 && `${failed} 项处理失败`, cannot > 0 && `${cannot} 项不可撤销`].filter(Boolean).join('，');
}

export const RollbackPage: React.FC<Props> = ({ report, selectedActions, onToggleAction, turnedOff, onRecover, onKeep, snapshots, rollingBackId, onRollback }) => {
  const [all, setAll] = useState(false);
  const closed = turnedOff.filter((e) => !e.backOn);
  const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

  const record = (snap: SnapshotRecord) => {
    const reversible = snap.items.filter((i) => canUndo(i, report));
    const busy = rollingBackId === snap.id;
    const title = describeItems(snap.items.filter((i) => !i.failed)) || (snap.items.every((i) => i.failed) ? '处理失败' : snap.summary);
    const note = snap.restored ? '' : undoNote(snap, report);
    return (
      <Row
        key={snap.id}
        wrap
        name={title}
        label={title}
        sub={`${time(snap.timestamp)}${note ? `，${note}` : ''}`}
        control={snap.restored ? <span className="tag ok">已撤销</span> : busy && <span className="mut">撤销中…</span>}
      >
        <ul>
          {snap.items.map((it) => (
            <li key={it.actionId}>
              <div className="t2">
                <p>{titleOf(it)}</p>
                {/* "Restore it on the history page" says nothing on the history page. */}
                {it.rollbackHint && !/^可在[「“]更改记录[」”]/.test(it.rollbackHint) && <p className="mut">{it.rollbackHint}</p>}
              </div>
              {it.failed && <span className="tag warn">处理失败</span>}
              {it.reversible && (snap.restored || it.restored) ? (
                <span className="tag ok">已恢复</span>
              ) : onAgain(it, report) ? (
                <span className="tag warn">已重新开启</span>
              ) : canUndo(it, report) ? (
                <button className="btn" onClick={() => onRollback(snap.id, [it.actionId])} disabled={rollingBackId !== null}>
                  {snap.items.length > 1 ? '撤销此项' : '撤销'}
                </button>
              ) : (
                !it.failed && <span className="tag">不可撤销</span>
              )}
            </li>
          ))}
        </ul>
        {/* Undoing one program is what the list above is for; this takes back everything done at that time. */}
        {snap.items.length > 1 && reversible.length > 1 && (
          <button className="btn" onClick={() => onRollback(snap.id)} disabled={rollingBackId !== null} aria-label={`全部撤销：${title}`}>
            {busy ? <LoaderCircle className="spin" /> : <Undo2 />}
            全部撤销
          </button>
        )}
      </Row>
    );
  };

  return (
    <>
      <Head
        title="更改记录"
        sub={closed.length > 0 ? '如软件出现异常，可在此恢复。' : 'iGuard 关闭或禁用的程序会显示在此处，可随时恢复。'}
      />
      {backOnSection({ entries: turnedOff, onKeep, selectedActions, onToggleAction })}
      {closed.length > 0 && <ClosedList entries={closed} busy={rollingBackId !== null} onRecover={onRecover} />}
          <Section
            title="历史记录"
            note={snapshots.length > 0 ? `${snapshots.length} 次` : ''}
            right={
              <button className="btn" onClick={() => window.iguard.openSnapshotsDir()}>
                打开备份文件夹
              </button>
            }
            after={
              snapshots.length > 10 && (
                <div className="foot">
                  <button className="btn" onClick={() => setAll((v) => !v)} aria-expanded={all}>
                    {all ? '仅显示最近 10 次' : `查看全部 ${snapshots.length} 次`}
                  </button>
                </div>
              )
            }
          >
            {snapshots.length === 0 ? <Row name="暂无记录" /> : snapshots.slice(0, all ? undefined : 10).map(record)}
          </Section>
    </>
  );
};
