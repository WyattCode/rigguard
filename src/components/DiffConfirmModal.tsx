import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { Mark, btnGhost, btnPrimary } from './ui';

interface Props {
  open: boolean;
  actions: ActionItem[];
  executing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DiffConfirmModal: React.FC<Props> = ({ open, actions, executing, onCancel, onConfirm }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !executing) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, executing, onCancel]);

  if (!open) return null;
  const needsAdmin = actions.some((a) => a.requiresAdmin);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="执行前 Diff 确认"
    >
      <div className="w-full max-w-2xl rounded-3xl border border-paper/25 bg-ink overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.7)]">
        <div className="flex items-start justify-between gap-4 px-7 pt-6 pb-4">
          <div>
            <div className="font-mono text-xs tracking-[0.15em] text-dim">DIFF / 执行前确认</div>
            <h3 className="mt-1 text-3xl font-black tracking-tight">
              {actions.length} 项变更<span className="text-lime">。</span>
            </h3>
            <p className="mt-1 text-sm text-dim">写入前强制落盘 JSON 快照与独立回滚脚本，可随时按项撤销。</p>
          </div>
          <button
            onClick={onCancel}
            disabled={executing}
            className="w-9 h-9 rounded-full flex items-center justify-center text-dim hover:text-paper hover:bg-white/10 transition cursor-pointer disabled:opacity-40"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-7 max-h-[50vh] overflow-y-auto">
          {actions.map((act, idx) => (
            <div key={act.id} className="border-t border-rule py-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-bold">
                  <span className="font-mono text-lime mr-2">{String(idx + 1).padStart(2, '0')}</span>
                  {act.title}
                </div>
                {act.requiresAdmin ? <Mark kind="warn">合并 1 次 UAC</Mark> : <Mark kind="ok">用户态 · 无 UAC</Mark>}
              </div>
              <div className="font-mono text-[12.5px] leading-relaxed">
                <div className="flex gap-3 text-paper">
                  <span className="text-lime font-bold shrink-0">+</span>
                  <span>{act.impactNote}</span>
                </div>
                <div className="flex gap-3 text-dim">
                  <span className="shrink-0">↺</span>
                  <span>回滚：{act.rollbackNote}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-7 py-5 border-t border-rule">
          <div className="text-sm text-dim">
            {needsAdmin ? '系统级变更将合并触发 1 次 Windows UAC' : '纯用户态安全操作，点击即完成'}
          </div>
          <div className="flex items-center gap-2.5">
            <button onClick={onCancel} disabled={executing} className={btnGhost}>
              取消
            </button>
            <button onClick={onConfirm} disabled={executing} className={btnPrimary}>
              {executing ? '正在备份并执行…' : '确认备份并执行 →'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
