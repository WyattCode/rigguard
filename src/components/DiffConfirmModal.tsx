import React from 'react';
import type { ActionItem } from '../../electron/engine/types';
import { Dialog } from './ui';

interface Props {
  actions: ActionItem[];
  executing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Nothing on the to-do list happens until this is confirmed; each item says what it costs. */
export const DiffConfirmModal: React.FC<Props> = ({ actions, executing, onCancel, onConfirm }) => {
  const needsAdmin = actions.some((a) => a.requiresAdmin);
  return (
    <Dialog label="确认更改" onClose={onCancel} locked={executing} width={640}>
      <h2>应用 {actions.length} 项更改？</h2>
      <ul className="dl">
        {actions.map((a) => {
          // Ending a program and deleting files cannot be taken back.
          const final = a.kind === 'kill_process' || a.kind === 'clean_cache';
          return (
            <li key={a.id}>
              <div className="t">
                <b>{a.title}</b>
                <p>{a.impactNote}</p>
                <p>
                  {final ? '' : '撤销：'}
                  {a.rollbackNote}
                </p>
              </div>
              <span className={`tag ${final ? 'bad' : 'ok'}`}>{final ? '不可撤销' : '可撤销'}</span>
            </li>
          );
        })}
      </ul>
      <div className="acts">
        <span className="nt">应用前自动备份。{needsAdmin ? 'Windows 将请求 1 次管理员权限，请选择“是”。' : '不需要管理员权限。'}</span>
        <button data-safe className="btn" onClick={onCancel} disabled={executing}>
          取消
        </button>
        <button className="btn pri" onClick={onConfirm} disabled={executing}>
          {executing ? '正在应用…' : '备份并应用'}
        </button>
      </div>
    </Dialog>
  );
};
