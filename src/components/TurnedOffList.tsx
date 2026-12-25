import React, { useState } from 'react';
import { Search, Undo2 } from 'lucide-react';
import type { ActionItem } from '../../electron/engine/types';
import { startupToAction } from '../lib/actions';
import type { TurnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from './ProgramIcon';
import { QueueButton } from './ui';

interface Props {
  entries: TurnedOff[];
  busy: boolean;
  onRecover: (entry: TurnedOff) => void;
  /** Leave one on that was found on again. */
  onKeep: (entry: TurnedOff) => void;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

/** "Which program is not working?" instead of "which change on which day?". */
export const TurnedOffList: React.FC<Props> = ({ entries: all, busy, onRecover, onKeep, selectedActions, onToggleAction }) => {
  const [query, setQuery] = useState('');
  useProgramIcons(all.map((e) => e.iconPath || ''));
  const entries = all.filter((e) => !e.backOn);
  const back = all.filter((e) => e.backOn);
  const date = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((e) => e.name.toLowerCase().includes(needle));
  return (
    <>
      {back.length > 0 && (
        <section className="tile">
          <div>
            <h2>关过又打开的</h2>
            <p className="sm mut">可能是软件更新或它自己改回来的，也可能是在别处打开的。</p>
          </div>
          <ul className="list">
            {back.map((e) => {
              const action = startupToAction(e.backOn!);
              return (
                <li key={e.backOn!.id}>
                  <ProgramIcon name={e.name} path={e.iconPath} />
                  <span className="grow">
                    <b className="block truncate">{e.name}</b>
                    <span className="block truncate sm mut">{date(e.when)}关过，开机启动现在是开着的</span>
                  </span>
                  {!selectedActions.has(action.id) && (
                    <button className="btn plain" onClick={() => onKeep(e)} aria-label={`让 ${e.name} 开着`}>
                      让它开着
                    </button>
                  )}
                  <QueueButton queued={selectedActions.has(action.id)} idle="再关掉" undo="取消" label={`再关掉 ${e.name} 的开机启动`} onClick={() => onToggleAction(action)} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="tile">
        <div>
          <h2>已关闭的项目</h2>
          <p className="sm mut">{entries.length > 0 ? `${entries.length} 项` : '现在没有由 iGuard 关闭的项目。'}</p>
        </div>
        {entries.length > 6 && (
          <label className="field">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入软件名字" aria-label="按名字查找已关闭的软件" />
          </label>
        )}
        {entries.length > 0 && (
          <ul className="list max-h-80 overflow-y-auto">
            {shown.map((e) => (
              <li key={e.name}>
                <ProgramIcon name={e.name} path={e.iconPath} />
                <span className="grow">
                  <b className="block truncate">{e.name}</b>
                  <span className="block truncate sm mut">
                    {e.whats.join('，')} · {date(e.when)}
                  </span>
                </span>
                <button className="btn" onClick={() => onRecover(e)} disabled={busy} aria-label={`恢复 ${e.name}`}>
                  <Undo2 />
                  恢复
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="mut">没找到。iGuard 没有关过这个软件。</li>}
          </ul>
        )}
      </section>
    </>
  );
};
