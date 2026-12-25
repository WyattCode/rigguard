import React, { useState } from 'react';
import { Lock, Power, Search } from 'lucide-react';
import type { ActionItem, StartupItem, SystemScanReport } from '../../electron/engine/types';
import { startupToAction, STARTUP_SOURCE_LABEL } from '../lib/actions';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { bootPrograms } from '../lib/diagnose';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Banner, Bar, Empty, Strip, Switch, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

/** The program a start command runs, without its quotes and arguments; the full command stays in the tooltip. */
const programPath = (cmd: string) => (cmd.match(/^"([^"]+)"/)?.[1] ?? cmd.match(/^.*?\.exe\b/i)?.[0] ?? cmd).replace(/(?<!^)\\{2,}/g, '\\');

export const StartupPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  const [query, setQuery] = useState('');
  useProgramIcons(report?.startup.map((i) => i.iconPath || '') ?? []);
  if (!report) return null;

  const queued = (i: StartupItem) => selectedActions.has(startupToAction(i).id);
  const q = query.trim().toLowerCase();
  const items = report.startup
    .filter((i) => !q || `${i.label} ${i.publisher} ${i.command}`.toLowerCase().includes(q))
    .sort((a, b) => b.memMb - a.memMb || a.label.localeCompare(b.label, 'zh-CN'));
  const on = items.filter((i) => i.enabled);
  const off = items.filter((i) => !i.enabled);
  const max = Math.max(1, ...report.startup.map((i) => i.memMb));

  // The strips count programs, not entries, and leave services out, like the home page.
  const boot = bootPrograms(report);
  const next = bootPrograms({ ...report, startup: report.startup.map((i) => (queued(i) ? { ...i, enabled: !i.enabled } : i)) });
  const changed = report.startup.some(queued);
  const sum = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);
  const span = Math.max(sum(boot), sum(next), 1);
  const staying = new Set(next.map((p) => p.key));

  const row = (item: StartupItem) => {
    const isQueued = queued(item);
    const target = isQueued ? !item.enabled : item.enabled;
    return (
      <li key={item.id}>
        <ProgramIcon name={item.label} path={item.iconPath} />
        <div className="grow">
          <div className="row between">
            <h3 className="truncate" title={item.label}>
              {item.label} <span className="sm mut font-normal">{item.publisher}</span>
            </h3>
            {item.memMb >= 1 && <b className={`num${isQueued ? ' acct' : ''}`}>{fmtMb(item.memMb)}</b>}
          </div>
          {item.memMb >= 1 && (
            <div className="my-1">
              <Bar value={item.memMb} max={max} hi={isQueued} />
            </div>
          )}
          <p className={item.about ? 'sm' : 'sm mut'}>{item.about || UNKNOWN_PROGRAM}</p>
          <p className="sm mut truncate" title={item.command}>
            {STARTUP_SOURCE_LABEL[item.source]}
            {item.requiresAdmin ? '，改它需要管理员确认' : ''}
            {item.running || item.runningUnknown ? '' : '，现在没在运行'} · {programPath(item.command)}
          </p>
          {item.caution && item.enabled && <p className="sm warnt">{item.caution}</p>}
        </div>
        <div className="ctl">
          {item.locked ? (
            <span className="tag">
              <Lock />
              受保护
            </span>
          ) : (
            <div className="swbox">
              <Switch on={target} label={`${item.label} 开机启动`} onClick={() => onToggleAction(startupToAction(item))} />
              {isQueued && <span>{item.enabled ? '将关闭' : '将开启'}</span>}
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="col">
      {!report.startupRead && (
        <section className="tile alarm">
          <p className="warnt">这次没有读到开机启动项，请回首页点“重新体检”。</p>
        </section>
      )}
      <Banner
        title={changed ? `处理后开机启动 ${next.length} 个程序` : `现在开机启动 ${boot.length} 个程序`}
        sub={
          changed
            ? `现在 ${boot.length} 个。上面的绿色部分将关闭，下面是处理后。`
            : `运行中的占 ${fmtMb(sum(boot))}（不含系统服务）`
        }
        actions={
          <label className="field w-[220px]">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜程序或公司名" aria-label="搜索开机启动程序" />
          </label>
        }
      >
        <div className="wide">
          <Strip parts={boot.map((p) => ({ key: p.key, name: p.name, value: p.mb, hi: !staying.has(p.key) }))} max={span} label="现在开机启动程序占用的内存" />
          {changed && <Strip parts={next.map((p) => ({ key: p.key, name: p.name, value: p.mb }))} max={span} label="处理后开机启动程序占用的内存" />}
        </div>
      </Banner>
      {items.length === 0 ? (
        <section className="tile">
          <Empty icon={<Search />} title={`没找到“${query}”`} />
        </section>
      ) : (
        <div className="tg two-col">
          <section className="tile">
            <div>
              <h2>开机时会启动（{on.length} 项）</h2>
              <p className="sm mut">关闭不会卸载软件。</p>
            </div>
            {on.length ? <ul className="list">{on.map(row)}</ul> : <p className="mut">没有符合的项目。</p>}
          </section>
          <section className="tile">
            <div>
              <h2>已经关掉的（{off.length} 项）</h2>
            </div>
            {off.length ? (
              <ul className="list">{off.map(row)}</ul>
            ) : (
              <Empty icon={<Power />}>
                <p>还没有关掉任何程序。</p>
              </Empty>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
