import React, { useEffect, useRef } from 'react';
import { btnGhost, btnPrimary } from './ui';

interface Props {
  open: boolean;
  title: string;
  text: string;
  confirm: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** A yes/no question for things that cannot be taken back. Escape and the focused button both say no. */
export const ConfirmDialog: React.FC<Props> = ({ open, title, text, confirm, onCancel, onConfirm }) => {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
      <div role="alertdialog" aria-modal="true" aria-label={title} className="w-[400px] max-w-full rounded-[10px] bg-card border border-line shadow-pop p-6">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-[13px] text-mute">{text}</p>
        <div className="mt-6 flex justify-end gap-2.5">
          <button ref={cancel} onClick={onCancel} className={btnGhost}>
            取消
          </button>
          <button onClick={onConfirm} className={btnPrimary}>
            {confirm}
          </button>
        </div>
      </div>
    </div>
  );
};
