import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { TurnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from './ProgramIcon';
import { SectionTitle, btnSmall, panel } from './ui';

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
    <div>
      <SectionTitle aside={`现在关着 ${entries.length} 个`}>关掉之后，哪个软件不对劲？</SectionTitle>
      <section className={`${panel} overflow-hidden`}>
        {entries.length > 6 && (
          <div className="px-[18px] py-2.5 border-b border-line">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入软件名字"
              aria-label="按名字查找已关闭的软件"
              className="w-full h-8 px-3 rounded-[5px] border border-line2 bg-bg text-[13px]"
            />
          </div>
        )}
        <ul className="divide-y divide-line max-h-72 overflow-y-auto">
          {shown.map((e) => (
            <li key={e.name} className="flex items-center gap-3 px-[18px] py-2.5">
              <ProgramIcon name={e.name} path={e.iconPath} />
              <span className="flex-1 min-w-0">
                <span className="block truncate font-semibold">{e.name}</span>
                <span className="block truncate text-xs text-mute">
                  {e.whats.join('，')} · {new Date(e.when).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
                </span>
              </span>
              <button onClick={() => onRecover(e)} disabled={busy} className={btnSmall}>
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                恢复
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-[18px] py-4 text-[13px] text-mute">没有叫这个名字的。iGuard 没有关过它。</li>}
        </ul>
      </section>
    </div>
  );
};
