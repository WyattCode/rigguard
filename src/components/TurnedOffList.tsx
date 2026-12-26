import React, { useState } from 'react';
import { Search, Undo2 } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { startupToAction } from '../lib/actions';
import type { TurnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from './ProgramIcon';
import { QueueButton, Row, Section } from './ui';

const date = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });

interface BackOn {
  entries: TurnedOff[];
  /** Leave one on that was found on again. */
  onKeep: (entry: TurnedOff) => void;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

/** Startup entries that iGuard switched off and that are on again; nothing when there are none. */
export function backOnSection({ entries, onKeep, selectedActions, onToggleAction }: BackOn): React.ReactNode {
  const back = entries.filter((e) => e.backOn);
  if (back.length === 0) return null;
  return (
    <Section key="back" title="关过又打开的" note="软件更新后自己改回来的，或在别处打开的">
      {back.map((e) => {
        const action = startupToAction(e.backOn!);
        const queued = selectedActions.has(action.id);
        return (
          <Row
            key={e.backOn!.id}
            name={e.name}
            icon={<ProgramIcon name={e.name} path={e.iconPath} />}
            sub={queued ? '将关闭，确认后才会改' : `${date(e.when)}关过，现在开着`}
            warn
            control={
              <>
                {!queued && (
                  <button className="btn" onClick={() => onKeep(e)} aria-label={`让 ${e.name} 开着`}>
                    让它开着
                  </button>
                )}
                <QueueButton queued={queued} idle="再关掉" undo="取消" label={`再关掉 ${e.name} 的开机启动`} onClick={() => onToggleAction(action)} />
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
  useProgramIcons(entries.map((e) => e.iconPath || ''));
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((e) => e.name.toLowerCase().includes(needle));
  return (
    <Section
      title="iGuard 关掉的"
      note={`${entries.length} 项`}
      before={
        entries.length > 6 && (
          <label className="field">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入软件名字" aria-label="按名字查找关掉的软件" />
          </label>
        )
      }
    >
      {shown.map((e) => (
        <Row
          key={e.name}
          name={e.name}
          icon={<ProgramIcon name={e.name} path={e.iconPath} />}
          sub={`${e.whats.join('，')}，${date(e.when)}`}
          control={
            <button className="btn" onClick={() => onRecover(e)} disabled={busy} aria-label={`恢复 ${e.name}`}>
              <Undo2 />
              恢复
            </button>
          }
        />
      ))}
      {shown.length === 0 && <Row name="没找到" sub="iGuard 没有关过这个软件" />}
    </Section>
  );
};
