import React from 'react';
import { ShieldAlert, RotateCcw, X, CheckCircle2 } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';

interface Props {
  open: boolean;
  actions: ActionItem[];
  executing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DiffConfirmModal: React.FC<Props> = ({ open, actions, executing, onCancel, onConfirm }) => {
  if (!open) return null;
  const needsAdmin = actions.some((a) => a.requiresAdmin);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md p-4">
      <div
        className="w-full max-w-xl rounded-2xl border border-white/15 bg-[#161a24]/95 shadow-2xl overflow-hidden"
        style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), 0 24px 60px rgba(0,0,0,0.65)' }}
      >
        <div className="flex items-start justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#fbbf24]/15 border border-[#fbbf24]/30 flex items-center justify-center text-[#fbbf24]">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">执行前 Diff 确认 · 自动快照护航</h3>
              <p className="text-xs text-[#94a3b8]">写入前强制落盘 JSON 快照与独立回滚脚本，支持随时按项撤销</p>
            </div>
          </div>
          <button
            onClick={onCancel}
            disabled={executing}
            className="text-[#94a3b8] hover:text-white p-1 rounded-lg transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-2.5 max-h-[54vh] overflow-y-auto">
          {actions.map((act, idx) => (
            <div key={act.id} className="mica-panel rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">
                  <span className="font-mono text-[#38bdf8] mr-1.5">{idx + 1}.</span>
                  {act.title}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    act.requiresAdmin
                      ? 'text-[#fbbf24] bg-[#fbbf24]/15'
                      : 'text-[#34d399] bg-[#34d399]/15'
                  }`}
                >
                  {act.requiresAdmin ? '合并 1 次 UAC' : '用户态 · 无 UAC'}
                </span>
              </div>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                <span className="text-[#cbd5e1]">影响说明：</span>
                {act.impactNote}
              </p>
              <p className="text-[11px] text-[#64748b] flex items-center gap-1">
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>回滚：{act.rollbackNote}</span>
              </p>
            </div>
          ))}
        </div>

        <div className="px-5 py-3.5 bg-white/[0.02] border-t border-white/10 flex items-center justify-between gap-3">
          <div className="text-xs text-[#94a3b8]">
            {needsAdmin ? '系统级变更将合并触发 1 次 Windows UAC' : '纯用户态安全操作，点击即完成'}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onCancel}
              disabled={executing}
              className="px-3.5 py-2 rounded-lg text-xs font-medium mica-panel mica-hover text-[#cbd5e1] disabled:opacity-50"
            >
              取消
            </button>
            <button
              onClick={onConfirm}
              disabled={executing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-[#38bdf8] hover:bg-[#0ea5e9] text-[#08121c] transition disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {executing ? '正在备份并执行...' : '确认备份并执行'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
