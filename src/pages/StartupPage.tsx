import React, { useState } from 'react';
import { Lock, Power, Search } from 'lucide-react';
import type { ActionItem, StartupItem, SystemScanReport } from '../../electron/engine/types';
import { startupToAction, STARTUP_SOURCE_LABEL } from '../lib/actions';
import { bootPrograms } from '../lib/diagnose';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Bar, Empty, Strip, Switch, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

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
          <p className="sm mut truncate" title={item.command}>
            {STARTUP_SOURCE_LABEL[item.source]}
            {item.requiresAdmin ? '，改它需要管理员确认' : ''}
            {item.running ? '' : '，现在没在运行'} · {item.command}
          </p>
          {item.caution && item.enabled && <p className="sm warnt">{item.caution}</p>}
        </div>
        {item.locked ? (
          <span className="tag flex-none">
            <Lock />
            受保护
          </span>
        ) : (
          <div className="swbox">
            <Switch on={target} label={`${item.label} 开机启动`} onClick={() => onToggleAction(startupToAction(item))} />
            {isQueued && <span>{item.enabled ? '将关闭' : '将开启'}</span>}
          </div>
        )}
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
      <section className={`tile${changed ? ' lead' : ''}`}>
        <div className="row between wrap">
          <div className="times">
            <div>
              <p className="sm mut">现在开机启动的程序</p>
              <span className="num big-num">
                {boot.length}
                <small>个 · 运行中占 {fmtMb(sum(boot))}</small>
              </span>
            </div>
            {changed && (
              <div>
                <p className="sm mut">确认执行后</p>
                <span className="num big-num acct">
                  {next.length}
                  <small>个 · {fmtMb(sum(next))}</small>
                </span>
              </div>
            )}
          </div>
          <label className="field w-[220px]">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜程序或公司名" aria-label="搜索开机启动程序" />
          </label>
        </div>
        <Strip parts={boot.map((p) => ({ key: p.key, name: p.name, value: p.mb, hi: !staying.has(p.key) }))} max={span} label="现在开机启动程序占用的内存" />
        {changed && <Strip parts={next.map((p) => ({ key: p.key, name: p.name, value: p.mb }))} max={span} label="执行后开机启动程序占用的内存" />}
        <p className="sm">
          {changed ? '上面一条里薄荷色是将关闭的；下面一条是执行后的样子。' : '每一段是一个程序，越长占的内存越多。拨下面的开关，这里会先显示变化。'}
          系统服务不计在内。
        </p>
      </section>
      {items.length === 0 ? (
        <section className="tile">
          <Empty icon={<Search />} title={`没找到“${query}”`}>
            <p>换个词试试，可以搜程序名或公司名。</p>
          </Empty>
        </section>
      ) : (
        <div className="tg two-col">
          <section className="tile">
            <div>
              <h2>开机时会启动（{on.length} 项）</h2>
              <p className="sm mut">一个程序可能占好几项。关掉开关不会卸载程序。</p>
            </div>
            {on.length ? <ul className="list">{on.map(row)}</ul> : <p className="mut">没有符合的项目。</p>}
          </section>
          <section className="tile">
            <div>
              <h2>已经关掉的（{off.length} 项）</h2>
              <p className="sm mut">打开开关就能恢复开机启动。</p>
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
