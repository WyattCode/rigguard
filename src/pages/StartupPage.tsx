import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, StartupItem, SystemScanReport } from '../../electron/engine/types';
import { startupToAction, STARTUP_SOURCE_LABEL } from '../lib/actions';
import { PAGE_LABEL } from '../lib/labels';
import { PageHead, SectionTitle, Mark, Switch, panel } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

export const StartupPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  const [query, setQuery] = useState('');
  if (!report) return null;

  const q = query.trim().toLowerCase();
  const items = report.startup.filter((i) => !q || `${i.label} ${i.publisher} ${i.command}`.toLowerCase().includes(q));
  const on = items.filter((i) => i.enabled);
  const off = items.filter((i) => !i.enabled);

  const row = (item: StartupItem, idx: number) => {
    const action = startupToAction(item);
    const queued = selectedActions.has(action.id);
    const next = queued ? !item.enabled : item.enabled;
    return (
      <div key={item.id} className={`px-[18px] py-3 flex items-center justify-between gap-5 ${idx > 0 ? 'border-t border-line' : ''} ${queued ? 'bg-hover' : ''}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold truncate max-w-[28ch]" title={item.label}>{item.label}</span>
            <span className="text-xs text-mute">{STARTUP_SOURCE_LABEL[item.source]}</span>
            {item.requiresAdmin && <span className="text-xs text-mute">需管理员确认</span>}
          </div>
          <div className="text-[13px] text-mute truncate" title={item.command}>
            {item.publisher ? `${item.publisher} · ` : ''}
            {item.command}
          </div>
          {item.caution && <Mark kind="warn">{item.caution}</Mark>}
        </div>
        {item.locked ? (
          <span className="shrink-0 inline-flex items-center gap-1.5 text-[13px] text-mute">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" /> 受保护
          </span>
        ) : (
          <Switch
            on={next}
            label={item.label}
            text={queued ? (next ? '将开启' : '将关闭') : item.enabled ? '已开启' : '已关闭'}
            onClick={() => onToggleAction(action)}
          />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-2">
      <PageHead
        compact
        title={PAGE_LABEL.startup}
        desc="开机时会自己启动的程序、服务和计划任务。关掉用不上的，开机更快，后台更清爽；只是不再自动启动，不会卸载软件。"
        right={
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索…"
            aria-label="搜索开机启动项"
            className="h-8 px-3 rounded-[5px] text-[13px] bg-card border border-mute/70 text-fg placeholder:text-mute outline-none focus:border-accent w-44"
          />
        }
      />
      {!report.startupRead && <div className={`${panel} px-[18px] py-3.5`}><Mark kind="warn">这次没有读到开机启动项，请回首页点“重新体检”。</Mark></div>}
      <section>
        <SectionTitle aside={`${on.length} 项`}>开机会自动启动</SectionTitle>
        <div className={`${panel} overflow-hidden`}>
          {on.length ? on.map(row) : <div className="px-[18px] py-3.5 text-[13px] text-mute">没有匹配的项目。</div>}
        </div>
      </section>
      {off.length > 0 && (
        <section>
          <SectionTitle aside={`${off.length} 项`}>已经关掉</SectionTitle>
          <div className={`${panel} overflow-hidden`}>{off.map(row)}</div>
        </section>
      )}
    </div>
  );
};
