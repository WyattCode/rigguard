import React, { useState } from 'react';
import { Search, Undo2 } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { startupToAction } from '../lib/actions';
import type { TurnedOff } from '../lib/turnedOff';
import { QueueButton, Row, Section } from './ui';

const date = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });

interface BackOn {
  entries: TurnedOff[];
  /** Leave one on that was found on again. */
  onKeep: (entry: TurnedOff) => void;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

/** Startup entries that iSweep switched off and that are on again; nothing when there are none. */
export function backOnSection({ entries, onKeep, selectedActions, onToggleAction }: BackOn): React.ReactNode {
  const back = entries.filter((e) => e.backOn);
  if (back.length === 0) return null;
  return (
    <Section key="back" title="已重新开启的程序" note="由软件更新或在其他位置重新开启">
      {back.map((e) => {
        const action = startupToAction(e.backOn!);
        const queued = selectedActions.has(action.id);
        return (
          <Row
            key={e.backOn!.id}
            name={e.name}
            sub={queued ? '将关闭，待应用' : `${date(e.when)}关闭，现已重新开启`}
            warn
            control={
              <>
                {!queued && (
                  <button className="btn" onClick={() => onKeep(e)} aria-label={`保持 ${e.name} 开启`}>
                    保持开启
                  </button>
                )}
                <QueueButton queued={queued} idle="重新关闭" undo="取消" label={`重新关闭 ${e.name} 的开机启动`} onClick={() => onToggleAction(action)} />
              </>
            }
          />
        );
      })}
    </Section>
  );
}

/** "Which program is not working?" instead of "which change on which day?". */
export const ClosedList: React.FC<{ entries: TurnedOff[]; busy: boolean; onRecover: (entry: TurnedOff) => void }> = ({ entries, busy, onRecover }) => {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((e) => e.name.toLowerCase().includes(needle));
  return (
    <Section
      title="可恢复的项目"
      note={`${entries.length} 项，由 iSweep 更改`}
      before={
        entries.length > 6 && (
          <label className="field">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索程序" aria-label="按名称搜索可恢复的项目" />
          </label>
        )
      }
    >
      {shown.map((e) => (
        <Row
          key={e.name}
          name={e.name}
          sub={`${e.whats.join('，')}，${date(e.when)}${e.uncertain ? '，上次恢复结果不确定' : ''}`}
          control={
            <button className="btn" onClick={() => onRecover(e)} disabled={busy} aria-label={`${e.uncertain ? '重试恢复' : '恢复'} ${e.name}`}>
              <Undo2 />
              {e.uncertain ? '重试恢复' : '恢复'}
            </button>
          }
        />
      ))}
      {shown.length === 0 && <Row name="未找到" sub="没有该程序的可恢复记录" />}
    </Section>
  );
};
