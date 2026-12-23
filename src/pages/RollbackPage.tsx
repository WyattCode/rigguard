import React, { useState } from 'react';
import { RotateCcw, FolderOpen } from 'lucide-react';
import type { MetricPoint, SnapshotRecord } from '../../electron/engine/types';
import { PAGE_LABEL } from '../lib/labels';
import type { TurnedOff } from '../lib/turnedOff';
import { TurnedOffList } from '../components/TurnedOffList';
import { PageHead, SectionTitle, Mark, btnGhost, btnSmall, btnPrimary, panel } from '../components/ui';

interface Props {
  turnedOff: TurnedOff[];
  onRecover: (entry: TurnedOff) => void;
  snapshots: SnapshotRecord[];
  history: MetricPoint[];
  onResetHistory: () => void;
  rollingBackId: string | null;
  onRollback: (snapshotId: string, actionIds?: string[]) => void;
  onOpenFolder: () => void;
}

export const RollbackPage: React.FC<Props> = ({ turnedOff, onRecover, snapshots, history, rollingBackId, onRollback, onOpenFolder, onResetHistory }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const first = history[0];
  const last = history[history.length - 1];

  return (
    <div className="space-y-6 pt-4 pb-2">
      <PageHead
        compact
        title={PAGE_LABEL.rollback}
        desc="每次修改前都会自动备份。改错了，可以整次撤销，也可以只撤销其中一项。"
        right={
          <button onClick={onOpenFolder} className={btnGhost}>
            <FolderOpen className="w-4 h-4" />
            打开备份文件夹
          </button>
        }
      />

      {turnedOff.length > 0 && <TurnedOffList entries={turnedOff} busy={rollingBackId !== null} onRecover={onRecover} />}

      {first && last && (
        <div>
          <SectionTitle aside={history.length > 1 ? `从 ${new Date(first.t).toLocaleDateString('zh-CN')} 起` : '刚开始记录'}>前后对比</SectionTitle>
          <section className={`${panel} px-[18px] py-3.5`}>
            <div className="grid grid-cols-4 gap-3">
              {([
                ['开机启动项', first.startupOn, last.startupOn, '项'],
                ['运行中的进程', first.processCount, last.processCount, '个'],
                ['空闲内存', first.freeRamGb, last.freeRamGb, 'GB'],
                ['C 盘剩余', first.cFreeGb, last.cFreeGb, 'GB']
              ] as const).map(([label, before, now, unit]) => (
                <div key={label}>
                  <div className="text-xs text-mute">{label}</div>
                  <div className="mt-1 tabular-nums">
                    <span className="text-mute">{before} → </span>
                    <span className="text-lg font-semibold">{now}</span>
                    <span className="text-xs text-mute"> {unit}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-3 text-xs text-mute">
              <span>左边是第一次记录，右边是现在。内存和进程数会随你正在用的软件波动。</span>
              <button onClick={onResetHistory} className="shrink-0 hover:text-fg underline cursor-pointer">从现在重新记录</button>
            </div>
          </section>
        </div>
      )}

      {snapshots.length === 0 ? (
        <section className={`${panel} py-14 text-center space-y-1.5`}>
          <div className="text-lg font-semibold">还没有更改记录</div>
          <p className="text-[13px] text-mute">第一次清理、禁止后台程序或修改系统设置之后，记录会出现在这里。</p>
        </section>
      ) : (
        <section className={`${panel} overflow-hidden`}>
          {snapshots.map((snap, idx) => {
            const reversibleItems = snap.items.filter((i) => i.reversible && !i.restored);
            const isExpanded = expandedId === snap.id;
            const isBusy = rollingBackId === snap.id;
            return (
              <div key={snap.id} className={idx > 0 ? 'border-t border-line' : ''}>
                <div className="px-[18px] py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-sm text-accent font-semibold tabular-nums">
                        {new Date(snap.timestamp).toLocaleString('zh-CN', { hour12: false })}
                      </span>
                      {snap.restored && <Mark kind="ok">已还原</Mark>}
                    </div>
                    <div className="font-semibold truncate">{snap.summary}</div>
                    <div className="text-[13px] text-mute">
                      共 {snap.items.length} 项更改，{snap.restored ? '已经撤销' : `其中 ${reversibleItems.length} 项可以撤销`}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : snap.id)}
                      aria-expanded={isExpanded}
                      className={btnSmall}
                    >
                      {isExpanded ? '收起' : '逐项查看'}
                    </button>
                    {reversibleItems.length > 0 && !snap.restored && (
                      <button onClick={() => onRollback(snap.id)} disabled={isBusy} className={`${btnPrimary} !h-8 !px-3.5 !text-[13px]`}>
                        <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        {isBusy ? '撤销中…' : '整次撤销'}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="bg-bg/60 border-t border-line px-[18px] py-1">
                    {snap.items.map((it) => (
                      <div
                        key={it.actionId}
                        className="flex items-center justify-between gap-3 text-sm py-2.5 border-b border-line last:border-0"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{it.title}</div>
                          <div className="text-[13px] text-mute">{it.rollbackHint}</div>
                        </div>
                        {it.reversible && (snap.restored || it.restored) ? (
                          <Mark kind="ok">已还原</Mark>
                        ) : it.reversible ? (
                          <button onClick={() => onRollback(snap.id, [it.actionId])} disabled={isBusy} className={btnSmall}>
                            只撤销这项
                          </button>
                        ) : (
                          <Mark kind="dim">清理类，无法撤销</Mark>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
};
