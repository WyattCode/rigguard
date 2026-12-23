import React, { useState } from 'react';
import { CircleCheck, Search, Undo2 } from 'lucide-react';
import type { TurnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from './ProgramIcon';
import { Empty } from './ui';

interface Props {
  entries: TurnedOff[];
  busy: boolean;
  onRecover: (entry: TurnedOff) => void;
}

/** "Which program is not working?" instead of "which change on which day?". */
export const TurnedOffList: React.FC<Props> = ({ entries, busy, onRecover }) => {
  const [query, setQuery] = useState('');
  useProgramIcons(entries.map((e) => e.iconPath || ''));
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((e) => e.name.toLowerCase().includes(needle));
  return (
    <section className="tile">
      <div>
        <h2>关掉之后，哪个软件不对劲？</h2>
        <p className="sm mut">{entries.length > 0 ? `现在有 ${entries.length} 样是关着的。找到它点“恢复”，就和以前一样了。` : '现在没有东西是关着的。'}</p>
      </div>
      {entries.length > 6 && (
        <label className="field">
          <Search />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入软件名字" aria-label="按名字查找已关闭的软件" />
        </label>
      )}
      {entries.length === 0 ? (
        <Empty icon={<CircleCheck />} title="没有被关掉的东西">
          <p>开机启动和后台程序都是原样。</p>
        </Empty>
      ) : (
        <ul className="list max-h-80 overflow-y-auto">
          {shown.map((e) => (
            <li key={e.name}>
              <ProgramIcon name={e.name} path={e.iconPath} />
              <span className="grow">
                <b className="block truncate">{e.name}</b>
                <span className="block truncate sm mut">
                  {e.whats.join('，')} · {new Date(e.when).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
                </span>
              </span>
              <button className="btn" onClick={() => onRecover(e)} disabled={busy} aria-label={`恢复 ${e.name}`}>
                <Undo2 />
                恢复
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="mut">没有叫这个名字的。iGuard 没有关过它。</li>}
        </ul>
      )}
    </section>
  );
};
