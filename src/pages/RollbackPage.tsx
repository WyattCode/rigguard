import React, { useState } from 'react';
import { RotateCcw, FolderOpen, Clock, CheckCircle2 } from 'lucide-react';
import type { SnapshotRecord } from '../../electron/engine/types';

interface Props {
  snapshots: SnapshotRecord[];
  rollingBackId: string | null;
  onRollback: (snapshotId: string, actionIds?: string[]) => void;
  onOpenFolder: () => void;
}

export const RollbackPage: React.FC<Props> = ({
  snapshots,
  rollingBackId,
  onRollback,
  onOpenFolder
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">快照时间轴与单模块还原</h2>
          <p className="text-xs text-[#94a3b8]">每次执行前自动生成 JSON 快照与独立回滚脚本，支持整次还原或仅撤销单项</p>
        </div>
        <button
          onClick={onOpenFolder}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium mica-panel mica-hover text-[#cbd5e1]"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#38bdf8]" />
          打开快照目录
        </button>
      </div>

      {snapshots.length === 0 ? (
        <div className="mica-panel rounded-2xl p-10 text-center space-y-2">
          <Clock className="w-6 h-6 text-[#64748b] mx-auto" />
          <div className="text-sm font-medium text-white">暂无通过 RigGuard 生成的变更快照</div>
          <p className="text-xs text-[#94a3b8]">首次通过本工具执行清理、服务封印或开关调优后，回滚记录将自动展示在此处。</p>
        </div>
      ) : (
        <div className="space-y-3">
          {snapshots.map((snap) => {
            const reversibleItems = snap.items.filter((i) => i.reversible);
            const isExpanded = expandedId === snap.id;
            const isBusy = rollingBackId === snap.id;
            return (
              <div key={snap.id} className="mica-panel rounded-2xl overflow-hidden">
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[#38bdf8] font-semibold">
                        {new Date(snap.timestamp).toLocaleString('zh-CN', { hour12: false })}
                      </span>
                      {snap.restored && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[#34d399]/15 text-[#34d399]">
                          <CheckCircle2 className="w-3 h-3" /> 已还原
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-white truncate">{snap.summary}</div>
                    <div className="text-xs text-[#94a3b8]">
                      共 {snap.items.length} 项（其中 {reversibleItems.length} 项支持系统级一键回滚）
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : snap.id)}
                      className="px-3 py-1.5 rounded-lg text-xs mica-panel mica-hover text-[#cbd5e1]"
                    >
                      {isExpanded ? '收起' : '单项明细'}
                    </button>
                    {reversibleItems.length > 0 && (
                      <button
                        onClick={() => onRollback(snap.id)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#fbbf24]/20 hover:bg-[#fbbf24]/30 text-[#fbbf24] border border-[#fbbf24]/30 transition disabled:opacity-50"
                      >
                        <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        {isBusy ? '回滚中...' : '整次还原'}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-white/[0.08] bg-black/20 p-3.5 space-y-2">
                    {snap.items.map((it) => (
                      <div
                        key={it.actionId}
                        className="flex items-center justify-between gap-3 text-xs py-1.5 border-b border-white/[0.06] last:border-0"
                      >
                        <div className="min-w-0">
                          <div className="text-white font-medium truncate">{it.title}</div>
                          <div className="text-[11px] text-[#94a3b8]">{it.rollbackHint}</div>
                        </div>
                        {it.reversible ? (
                          <button
                            onClick={() => onRollback(snap.id, [it.actionId])}
                            disabled={isBusy}
                            className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#fbbf24]/15 text-[#fbbf24] hover:bg-[#fbbf24]/25 transition"
                          >
                            仅还原此项
                          </button>
                        ) : (
                          <span className="shrink-0 text-[11px] text-[#64748b]">一次性清理</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
