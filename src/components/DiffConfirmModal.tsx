import React from 'react';
import type { ActionItem } from '../../electron/engine/types';
import { Dialog } from './ui';

interface Props {
  actions: ActionItem[];
  executing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const USUAL_WAY_BACK = '可在“更改记录”中恢复。';
/** Ending a program and deleting files cannot be taken back. */
const isFinal = (a: ActionItem) => a.kind === 'kill_process' || a.kind === 'clean_cache';

/** Nothing on the to-do list happens until this is confirmed; each item says what it costs. */
export const DiffConfirmModal: React.FC<Props> = ({ actions, executing, onCancel, onConfirm }) => {
  const needsAdmin = actions.some((a) => a.requiresAdmin);
  return (
    <Dialog label="确认更改" onClose={onCancel} locked={executing} width={640}>
      <h2>应用 {actions.length} 项更改？</h2>
      <ul className="dl">
        {actions.map((a) => {
          const final = isFinal(a);
          return (
            <li key={a.id}>
              <div className="t">
                <b>{a.title}</b>
                <p>{a.impactNote}</p>
                {/* The usual way back is said once, under the list. */}
                {a.rollbackNote !== USUAL_WAY_BACK && (
                  <p>
                    {final ? '' : '撤销：'}
                    {a.rollbackNote}
                  </p>
                )}
              </div>
              <span className={`tag ${final ? 'bad' : 'ok'}`}>{final ? '不可撤销' : '可撤销'}</span>
            </li>
          );
        })}
      </ul>
      <div className="acts">
        <span className="nt">
          {actions.some((a) => a.rollbackNote === USUAL_WAY_BACK) && (
            <>
              {/* Beside items that cannot be taken back, it has to say which ones it means. */}
              {actions.some(isFinal) ? `可撤销的项目${USUAL_WAY_BACK}` : USUAL_WAY_BACK}
              <br />
            </>
          )}
          {needsAdmin ? 'Windows 将请求 1 次管理员权限，请选择“是”。' : '无需管理员权限。'}
        </span>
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
