import React from 'react';
import { Dialog } from './ui';

interface Props {
  title: string;
  text: string;
  confirm: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** A yes/no question for things that cannot be taken back. Escape and the focused button both say no. */
export const ConfirmDialog: React.FC<Props> = ({ title, text, confirm, onCancel, onConfirm }) => (
  <Dialog label={title} onClose={onCancel} alert width={460}>
    <h2>{title}</h2>
    <p>{text}</p>
    <div className="acts">
      <button data-safe className="btn" onClick={onCancel}>
        取消
      </button>
      <button className="btn pri" onClick={onConfirm}>
        {confirm}
      </button>
    </div>
  </Dialog>
);
