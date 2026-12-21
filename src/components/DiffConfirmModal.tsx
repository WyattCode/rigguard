import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { Mark, btnGhost, btnPrimary } from './ui';
import { PAGE_LABEL, ADMIN_ONE, ADMIN_NONE } from '../lib/labels';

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="执行前确认"
    >
      <div className="w-full max-w-2xl rounded-xl border border-line bg-card overflow-hidden shadow-pop">
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div>
            <h3 className="text-xl font-semibold">确认 {actions.length} 项更改</h3>
            <p className="mt-1 text-[13px] text-mute">执行前会先自动备份，之后可以在「{PAGE_LABEL.rollback}」里整次或逐项撤销。</p>
          </div>
          <button
            onClick={onCancel}
            disabled={executing}
            className="w-8 h-8 rounded-md flex items-center justify-center text-mute hover:text-fg hover:bg-sel transition cursor-pointer disabled:opacity-40"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 max-h-[50vh] overflow-y-auto">
          {actions.map((act, idx) => (
            <div key={act.id} className="border-t border-line py-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-semibold">
                  <span className="text-mute font-normal tabular-nums mr-2">{String(idx + 1).padStart(2, '0')}</span>
                  {act.title}
                </div>
                {act.requiresAdmin ? <Mark kind="warn">{ADMIN_ONE}</Mark> : <Mark kind="ok">{ADMIN_NONE}</Mark>}
              </div>
              <div className="font-mono text-[12.5px] leading-relaxed rounded-md bg-bg px-3 py-2 space-y-0.5">
                <div className="flex gap-3 text-fg">
                  <span className="text-ok font-bold shrink-0" aria-label="变更">+</span>
                  <span>{act.impactNote}</span>
                </div>
                <div className="flex gap-3 text-mute">
                  <span className="shrink-0" aria-label="撤销方式">↺</span>
                  <span>撤销方式：{act.rollbackNote}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-line">
          <div className="text-[13px] text-mute">
            {needsAdmin ? 'Windows 会弹出 1 次管理员确认，点“是”即可' : '不需要管理员权限，点击后立即执行'}
          </div>
          <div className="flex items-center gap-2.5">
            <button onClick={onCancel} disabled={executing} className={btnGhost}>
              取消
            </button>
            <button onClick={onConfirm} disabled={executing} className={btnPrimary}>
              {executing ? '正在备份并执行…' : '备份并执行'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
