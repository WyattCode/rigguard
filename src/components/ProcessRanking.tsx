import React, { useState } from 'react';
import type { ActionItem, ProcessRow } from '../../electron/engine/types';
import { killToAction } from '../lib/actions';
import { SectionTitle, btnSmall, checkbox, panel } from './ui';

interface Props {
  processes: ProcessRow[];
  focusList: string[];
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onToggleFocus: (name: string) => void;
}

export const fmtMb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/** "What is using my computer": the busiest programs right now, by memory, CPU or file traffic. */
export const ProcessRanking: React.FC<Props> = ({ processes, focusList, selectedActions, onToggleAction, onToggleFocus }) => {
  const [by, setBy] = useState<'memMb' | 'cpuPct' | 'ioMbps'>('memMb');
  const [all, setAll] = useState(false);
  const sorted = [...processes].sort((a, b) => b[by] - a[by] || b.memMb - a.memMb);
  const rows = sorted.slice(0, all ? 30 : 8);
  const tab = (key: 'memMb' | 'cpuPct' | 'ioMbps', text: string) => (
    <button onClick={() => setBy(key)} aria-pressed={by === key} className={`${btnSmall} ${by === key ? '!bg-sel font-semibold' : ''}`}>
      {text}
    </button>
  );

  return (
    <section>
      <SectionTitle aside={`共 ${processes.length} 个程序`}>谁在占用电脑</SectionTitle>
      <div className="flex gap-2 pb-2">
        {tab('memMb', '按内存')}
        {tab('cpuPct', '按 CPU')}
        {tab('ioMbps', '按读写')}
        {by === 'ioMbps' && <span className="self-center text-xs text-mute">体检那几秒里读写文件的速度，含硬盘缓存</span>}
      </div>
      <div className={`${panel} overflow-hidden`}>
        {rows.map((p, idx) => {
          const action = killToAction(p);
          const checked = selectedActions.has(action.id);
          const inFocus = focusList.includes(p.name);
          const offLimits = p.isSystem || p.isProtected;
          const why = p.isProtected ? '受保护，不会结束或暂停' : p.isSystem ? '系统进程，不能结束' : '勾选后结束它';
          return (
            <div key={p.name} className={`px-[18px] py-2.5 flex items-center gap-3.5 ${idx > 0 ? 'border-t border-line' : ''} ${checked ? 'bg-hover' : ''}`}>
              <input
                type="checkbox"
                checked={checked}
                disabled={offLimits}
                onChange={() => onToggleAction(action)}
                aria-label={`选择：结束 ${p.label}`}
                title={why}
                className={checkbox}
              />
              <div className="flex-1 min-w-0">
                <div className="truncate font-semibold" title={p.name}>{p.label}</div>
                <div className="text-xs text-mute truncate">
                  {p.name}
                  {p.count > 1 ? ` · ${p.count} 个进程` : ''}
                  {p.isProtected ? ' · 受保护' : p.isSystem ? ' · 系统' : ''}
                </div>
              </div>
              <div className="w-20 text-right tabular-nums">{fmtMb(p.memMb)}</div>
              <div className="w-16 text-right tabular-nums text-mute">{p.cpuPct}%</div>
              <div className="w-20 text-right tabular-nums text-mute">{p.ioMbps >= 0.05 ? `${p.ioMbps.toFixed(1)} MB/s` : '—'}</div>
              <button onClick={() => onToggleFocus(p.name)} disabled={offLimits} title={offLimits ? why : undefined} className={`${btnSmall} w-[104px]`}>
                {inFocus ? '移出专注' : '专注时暂停'}
              </button>
            </div>
          );
        })}
        {processes.length > 8 && (
          <button onClick={() => setAll((v) => !v)} className="w-full border-t border-line px-[18px] py-2.5 text-[13px] text-mute hover:bg-hover cursor-pointer">
            {all ? '收起' : '查看更多'}
          </button>
        )}
      </div>
    </section>
  );
};
