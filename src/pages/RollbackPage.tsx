import React, { useState } from 'react';
import { RotateCcw, FolderOpen } from 'lucide-react';
import type { SnapshotRecord } from '../../electron/engine/types';
import { PageHead, Mark, btnGhost, btnSmall, btnPrimary, panel } from '../components/ui';

interface Props {
  snapshots: SnapshotRecord[];
  rollingBackId: string | null;
  onRollback: (snapshotId: string, actionIds?: string[]) => void;
  onOpenFolder: () => void;
}

export const RollbackPage: React.FC<Props> = ({ snapshots, rollingBackId, onRollback, onOpenFolder }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-6 pb-2">
      <PageHead
        compact
        title="快照回滚"
        desc="每次执行前自动生成 JSON 快照与独立回滚脚本，支持整次还原或仅撤销单项。"
        right={
          <button onClick={onOpenFolder} className={btnGhost}>
            <FolderOpen className="w-4 h-4" />
            打开快照目录
          </button>
        }
      />

      {snapshots.length === 0 ? (
        <section className={`${panel} py-14 text-center space-y-1.5`}>
          <div className="text-lg font-semibold">还没有快照</div>
          <p className="text-[13px] text-mute">首次通过本工具执行清理、服务封印或开关调优后，回滚记录会出现在这里。</p>
        </section>
      ) : (
        <section className={`${panel} overflow-hidden`}>
          {snapshots.map((snap, idx) => {
            const reversibleItems = snap.items.filter((i) => i.reversible);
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
                      共 {snap.items.length} 项（其中 {reversibleItems.length} 项支持系统级一键回滚）
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : snap.id)}
                      aria-expanded={isExpanded}
                      className={btnSmall}
                    >
                      {isExpanded ? '收起' : '单项明细'}
                    </button>
                    {reversibleItems.length > 0 && (
                      <button onClick={() => onRollback(snap.id)} disabled={isBusy} className={`${btnPrimary} !h-8 !px-3.5 !text-[13px]`}>
                        <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        {isBusy ? '回滚中…' : '整次还原'}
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
                        {it.reversible ? (
                          <button onClick={() => onRollback(snap.id, [it.actionId])} disabled={isBusy} className={btnSmall}>
                            仅还原此项
                          </button>
                        ) : (
                          <Mark kind="dim">一次性清理</Mark>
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
