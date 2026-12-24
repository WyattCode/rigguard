import React from 'react';
import { TriangleAlert, Undo2 } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { Dialog } from './ui';
import { PAGE_LABEL } from '../lib/labels';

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
      <div>
        <h2>要改这 {actions.length} 项吗？</h2>
        <p className="sm mut">处理前会先自动备份，之后可以在「{PAGE_LABEL.rollback}」里整次或逐项撤销。</p>
      </div>
      <div className="body">
        <ul className="items">
          {actions.map((a) => {
            // Ending a program and deleting files cannot be taken back.
            const final = a.kind === 'kill_process' || a.kind === 'clean_cache';
            return (
              <li key={a.id} className={`item !block !p-3${final ? ' !bg-badbg' : ''}`}>
                <div className="row between wrap">
                  <h3 className={final ? 'badt' : undefined}>{a.title}</h3>
                  <span className={`tag ${final ? 'bad' : 'ok'}`}>
                    {final ? <TriangleAlert /> : <Undo2 />}
                    {final ? '不能撤销' : '可以撤销'}
                  </span>
                </div>
                <p className="sm">影响：{a.impactNote}</p>
                <p className="sm mut">撤销方式：{a.rollbackNote}</p>
                {a.requiresAdmin && <p className="sm mut">需要管理员确认</p>}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="acts">
        <span className="grow sm mut">{needsAdmin ? 'Windows 会弹出 1 次管理员确认，点“是”即可' : '不需要管理员权限，点击后立即处理'}</span>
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
