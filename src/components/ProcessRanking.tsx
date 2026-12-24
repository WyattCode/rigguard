import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, ProcessRow } from '../../electron/engine/types';
import { killToAction } from '../lib/actions';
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
const show = (p: ProcessRow, by: By) => (by === 'memMb' ? fmtMb(p.memMb) : by === 'cpuPct' ? `${p.cpuPct}%` : p.ioMbps >= 0.05 ? `${p.ioMbps.toFixed(1)} MB/s` : '—');

/** "What is using my computer": the busiest programs right now, by memory, CPU or file traffic. */
export const ProcessRanking: React.FC<Props> = ({ processes, focusList, selectedActions, onToggleAction, onToggleFocus }) => {
  const [by, setBy] = useState<By>('memMb');
  const [all, setAll] = useState(false);
  const sorted = [...processes].sort((a, b) => b[by] - a[by] || b.memMb - a.memMb);
  const rows = sorted.slice(0, all ? 30 : 8);
  const max = Math.max(0.1, sorted[0]?.[by] ?? 0);

  return (
    <section className="tile">
      <div className="row between wrap">
        <h2>谁占得最多</h2>
        <div className="seg" role="group" aria-label="排序方式">
          {(Object.keys(METRIC) as By[]).map((k) => (
            <button key={k} onClick={() => setBy(k)} aria-pressed={by === k}>
              {METRIC[k]}
            </button>
          ))}
        </div>
      </div>
      <p className="sm">
        {sorted[0] ? `现在${METRIC[by]}用得最多的是 ${sorted[0].label}（${show(sorted[0], by)}）。` : '没有正在运行的程序。'}
        {by === 'ioMbps' ? '这是体检那几秒里读写文件的速度，含硬盘缓存。' : ''}
      </p>
      <ul className="list rank">
        {rows.map((p) => {
          const action = killToAction(p);
          const queued = selectedActions.has(action.id);
          const inFocus = focusList.includes(p.name);
          const offLimits = p.isSystem || p.isProtected;
          const why = p.isProtected ? '受保护，不会结束或暂停' : '系统进程，不能结束';
          return (
            <li key={p.name}>
              <div className="row between">
                <h3 className="truncate" title={p.name}>
                  {p.label} <span className="sm mut font-normal">{p.count > 1 ? `${p.count} 个进程` : ''}</span>
                </h3>
                <b className="num">{show(p, by)}</b>
              </div>
              <div className="my-1.5">
                <Bar value={p[by]} max={max} hi={queued} />
              </div>
              <div className="row wrap between">
                <span className="sm mut">
                  {offLimits
                    ? why
                    : (Object.keys(METRIC) as By[])
                        .filter((m) => m !== by)
                        .map((m) => `${METRIC[m]} ${show(p, m)}`)
                        .join(' · ')}
                </span>
                <span className="row wrap !gap-2">
                  <QueueButton queued={inFocus} idle="专注时暂停" undo="专注时会暂停" label={`专注时暂停 ${p.label}`} disabled={offLimits} title={offLimits ? why : undefined} onClick={() => onToggleFocus(p.name)} />
                  {offLimits ? (
                    <button className="btn" disabled title={why}>
                      <Lock />
                      受保护
                    </button>
                  ) : (
                    <QueueButton queued={queued} idle="结束（待确认）" undo="取消结束" label={`${queued ? '取消结束' : '加入待结束'} ${p.label}`} onClick={() => onToggleAction(action)} />
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {processes.length > 8 && (
        <button className="btn" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? '只看前 8 个' : `查看更多（共 ${processes.length} 个）`}
        </button>
      )}
    </section>
  );
};
