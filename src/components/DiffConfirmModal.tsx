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
    <Dialog label="处理前确认" onClose={onCancel} locked={executing} width={640}>
      <h2>要改这 {actions.length} 项吗？</h2>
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
              <span className={`tag ${final ? 'bad' : 'ok'}`}>{final ? '不能撤销' : '可以撤销'}</span>
            </li>
          );
        })}
      </ul>
      <div className="acts">
        <span className="nt">处理前自动备份。{needsAdmin ? 'Windows 会弹出 1 次管理员确认，点“是”即可。' : '不需要管理员权限。'}</span>
        <button data-safe className="btn" onClick={onCancel} disabled={executing}>
          先不改
        </button>
        <button className="btn pri" onClick={onConfirm} disabled={executing}>
          {executing ? '正在备份并处理…' : '备份并处理'}
        </button>
      </div>
    </Dialog>
  );
};
