import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ActionItem, ProcessRow } from '../../electron/engine/types';
import { killToAction } from '../lib/actions';
import { ProgramIcon, useProgramIcons } from './ProgramIcon';
import { Bar, QueueButton, fmtMb } from './ui';

interface Props {
  processes: ProcessRow[];
  focusList: string[];
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onToggleFocus: (name: string) => void;
}

type By = 'memMb' | 'cpuPct' | 'ioMbps';

const METRIC: Record<By, string> = { memMb: '内存', cpuPct: '处理器', ioMbps: '磁盘读写' };
const show = (p: ProcessRow, by: By) => (by === 'memMb' ? fmtMb(p.memMb) : by === 'cpuPct' ? `${p.cpuPct}%` : `${p.ioMbps.toFixed(1)} MB/s`);

/** What not starting by itself means belongs on the startup page, not next to a button that ends the program. */
const aboutRunning = (about: string) => about.replace(/不自动(启动|运行)时[^。]*。/g, '');

const Row: React.FC<{ p: ProcessRow; by: By; max: number } & Pick<Props, 'focusList' | 'selectedActions' | 'onToggleAction' | 'onToggleFocus'>> = ({ p, by, max, focusList, selectedActions, onToggleAction, onToggleFocus }) => {
  const [open, setOpen] = useState(false);
  const action = killToAction(p);
  const queued = selectedActions.has(action.id);
  const inFocus = focusList.includes(p.name);
  const about = p.about && aboutRunning(p.about);
  const others = (Object.keys(METRIC) as By[]).filter((m) => m !== by && p[m] > 0).map((m) => `${METRIC[m]} ${show(p, m)}`);
  return (
    <li className="srow">
      <div className="sline rline">
        <button className="sopen" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`${p.label} 详情`}>
          {open ? <ChevronDown /> : <ChevronRight />}
          <ProgramIcon name={p.label} path={p.iconPath} />
          <span className="min-w-0">
            <h3 className="truncate" title={p.name}>
              {p.label}
            </h3>
            {(p.count > 1 || queued || inFocus) && (
              <span className="block truncate sm mut">{[p.count > 1 && `${p.count} 个进程`, queued && '待结束', inFocus && '专注时暂停'].filter(Boolean).join(' · ')}</span>
            )}
          </span>
        </button>
        <Bar value={p[by]} max={max} />
        <b className="num smem">{show(p, by)}</b>
      </div>
      {open && (
        <div className="sdet rdet">
          <div className="grow">
            {about && <p>{about}</p>}
            {others.length > 0 && <p className="mut">{others.join(' · ')}</p>}
            {(p.isProtected || p.isSystem) && <p className="mut">{p.isProtected ? '受保护，iGuard 不会结束或暂停它。' : '系统进程，不能结束。'}</p>}
          </div>
          {!p.isProtected && !p.isSystem && (
            <>
              <QueueButton queued={inFocus} idle="专注时暂停" undo="专注时会暂停" label={`专注时暂停 ${p.label}`} onClick={() => onToggleFocus(p.name)} />
              <QueueButton queued={queued} idle="结束" undo="取消结束" label={`${queued ? '取消结束' : '结束'} ${p.label}`} onClick={() => onToggleAction(action)} />
            </>
          )}
        </div>
      )}
    </li>
  );
};

/** "What is using my computer": the busiest programs right now, by memory, CPU or file traffic. */
export const ProcessRanking: React.FC<Props> = ({ processes, ...rest }) => {
  const [by, setBy] = useState<By>('memMb');
  const [all, setAll] = useState(false);
  // A program using none of it has no place in the ranking.
  const sorted = processes.filter((p) => p[by] >= (by === 'memMb' ? 1 : 0.1)).sort((a, b) => b[by] - a[by] || b.memMb - a.memMb);
  const rows = sorted.slice(0, all ? 30 : 8);
  const max = Math.max(0.1, sorted[0]?.[by] ?? 0);
  useProgramIcons(rows.map((p) => p.iconPath || ''));

  return (
    <section className="tile">
      <div className="row between wrap">
        <h2>占用排行</h2>
        <div className="seg" role="group" aria-label="排序方式">
          {(Object.keys(METRIC) as By[]).map((k) => (
            <button key={k} onClick={() => setBy(k)} aria-pressed={by === k}>
              {METRIC[k]}
            </button>
          ))}
        </div>
      </div>
      {!sorted[0] && <p className="sm mut">体检时没有程序在用{METRIC[by]}。</p>}
      {by === 'ioMbps' && sorted[0] && <p className="sm mut">体检那几秒的读写速度，含缓存。</p>}
      <ul className="list">
        {rows.map((p) => (
          <Row key={p.name} p={p} by={by} max={max} {...rest} />
        ))}
      </ul>
      {sorted.length > 8 && (
        <button className="btn" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? '只看前 8 个' : `查看前 ${Math.min(30, sorted.length)} 个`}
        </button>
      )}
    </section>
  );
};
