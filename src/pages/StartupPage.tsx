import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Power, Search } from 'lucide-react';
import type { ActionItem, StartupItem, SystemScanReport } from '../../electron/engine/types';
import { startupToAction, STARTUP_SOURCE_LABEL } from '../lib/actions';
import { UNKNOWN_PROGRAM, type PageId } from '../lib/labels';
import { bootPrograms } from '../lib/diagnose';
import { isFixed, startSections, type StartRow } from '../lib/startupGroups';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Banner, Bar, Empty, Strip, Switch, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onOpen: (page: PageId) => void;
}

/** The program a start command runs, without its quotes and arguments; the full command stays in the tooltip. */
const programPath = (cmd: string) => (cmd.match(/^"([^"]+)"/)?.[1] ?? cmd.match(/^.*?\.exe\b/i)?.[0] ?? cmd).replace(/(?<!^)\\{2,}/g, '\\');
const entryName = (i: StartupItem) => i.name.slice(i.name.lastIndexOf('\\') + 1) || i.label;

export const StartupPage: React.FC<Props> = ({ report, selectedActions, onToggleAction, onOpen }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [showServices, setShowServices] = useState(false);
  useProgramIcons(report?.startup.map((i) => i.iconPath || '') ?? []);
  if (!report) return null;

  const queued = (i: StartupItem) => selectedActions.has(startupToAction(i).id);
  const willBeOn = (i: StartupItem) => (queued(i) ? !i.enabled : i.enabled);
  const sections = startSections(report.startup);
  const q = query.trim().toLowerCase();
  const hit = (r: StartRow) => !q || [r.name, r.publisher, ...r.items.flatMap((i) => [i.label, i.name, i.command])].join(' ').toLowerCase().includes(q);
  const [can, keep, services, off] = [sections.can, sections.keep, sections.services, sections.off].map((l) => l.filter(hit));
  const serviceMb = services.reduce((a, r) => a + r.mb, 0);

  // Counted the same way as the home page: programs, with services left out.
  const boot = bootPrograms(report);
  const next = bootPrograms({ ...report, startup: report.startup.map((i) => ({ ...i, enabled: willBeOn(i) })) });
  const sum = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);
  const span = Math.max(sum(boot), sum(next), 1);
  const staying = new Set(next.map((p) => p.key));
  const changed = next.length !== boot.length || boot.some((p) => !staying.has(p.key));
  // One scale for every list on the page, so two bars of the same length mean the same amount.
  const max = Math.max(1, ...[...sections.can, ...sections.keep, ...sections.services, ...sections.off].map((r) => r.mb));

  /** The row's switch moves all of the program's own entries to the same side. */
  const flip = (r: StartRow, on: boolean) => {
    for (const i of r.main) if (willBeOn(i) !== on) onToggleAction(startupToAction(i));
  };

  const row = (r: StartRow) => {
    const isOpen = open === r.key;
    const on = r.main.some(willBeOn);
    const pending = r.main.filter(queued).length;
    const isQueued = pending > 0;
    // The description opens with the program's name, which already stands above it.
    const about = r.about?.startsWith(`${r.name}。`) ? r.about.slice(r.name.length + 1) || r.about : r.about;
    const listed = r.leftover && (report.apps.some((a) => `${r.key}\\`.startsWith(`${a.folder.toLowerCase()}\\`)) || report.sealedTargets.some((t) => t.startupEntries?.some((e) => r.items.some((i) => i.id === e.id))));
    return (
      <li key={r.key} className="srow">
        <div className="sline">
          <button className="sopen" onClick={() => setOpen(isOpen ? null : r.key)} aria-expanded={isOpen} aria-label={`${r.name} 详情`}>
            {isOpen ? <ChevronDown /> : <ChevronRight />}
            <ProgramIcon name={r.name} path={r.iconPath} />
            <span className="grow">
              <h3 className="truncate" title={r.name}>
                {r.name} {!r.about && r.publisher && <span className="sm mut font-normal">{r.publisher}</span>}
              </h3>
              {about && <span className={`sm block ${r.caution && !r.locked ? 'warnt' : 'mut'}`}>{about}</span>}
              {!r.about && r.caution && <span className="sm block warnt">{r.caution}</span>}
              {r.leftover && <span className="sm block warnt">关了开机启动，但现在还在后台运行。</span>}
            </span>
          </button>
          {listed ? (
            <button className="btn sact" onClick={() => onOpen('services')} aria-label={`去后台程序处理 ${r.name}`}>
              去处理
            </button>
          ) : (
            <span className="sbar">{r.mb >= 1 && <Bar value={r.mb} max={max} hi={isQueued && !on} />}</span>
          )}
          <span className="smem num">{r.mb >= 1 ? fmtMb(r.mb) : <span className="sm mut font-normal">{r.running || r.runningUnknown ? '' : '没在运行'}</span>}</span>
          <div className="sctl">
            {r.locked ? (
              <span className="tag">
                <Lock />
                受保护
              </span>
            ) : (
              <div className="swbox">
                <Switch on={on} label={`${r.name} 开机启动`} onClick={() => flip(r, !on)} />
                {/* With several entries, changing one of them need not change the program as a whole. */}
                {isQueued && <span>{on === r.main.some((i) => i.enabled) ? `改 ${pending} 项` : on ? '将开启' : '将关闭'}</span>}
              </div>
            )}
          </div>
        </div>
        {isOpen && (
          <ul className="sdet">
            {!r.about && <li className="mut">{UNKNOWN_PROGRAM}</li>}
            {r.items.map((i) => (
              <li key={i.id}>
                <div className="grow">
                  <p>
                    {entryName(i)}
                    <span className="mut">
                      {' · '}
                      {STARTUP_SOURCE_LABEL[i.source]}
                      {i.requiresAdmin ? '，改它需要管理员确认' : ''}
                      {i.enabled ? '' : '，已关闭'}
                    </span>
                  </p>
                  <p className="mut path" title={i.command}>
                    {programPath(i.command)}
                  </p>
                </div>
                {/* The row's own switch covers a program with a single entry; a protected one keeps its services too. */}
                {!isFixed(i) && (!r.locked || !i.enabled) && !(r.main.length === 1 && r.main[0] === i) && (
                  <div className="swbox">
                    <Switch on={willBeOn(i)} label={`${entryName(i)} 开机启动`} onClick={() => onToggleAction(startupToAction(i))} />
                    {queued(i) && <span>{i.enabled ? '将关闭' : '将开启'}</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const section = (title: string, note: string, rows: StartRow[]) =>
    rows.length > 0 && (
      <section className="tile">
        <div>
          <h2>{title}</h2>
          {note && <p className="sm mut">{note}</p>}
        </div>
        <ul className="list">{rows.map(row)}</ul>
      </section>
    );

  const servicesOpen = showServices || Boolean(q);
  return (
    <div className="col">
      {!report.startupRead && (
        <section className="tile alarm">
          <p className="warnt">这次没有读到开机启动项，请回首页点“重新体检”。</p>
        </section>
      )}
      <Banner
        title={changed ? `处理后开机启动 ${next.length} 个程序` : `开机启动 ${boot.length} 个程序`}
        sub={changed ? `现在 ${boot.length} 个。${boot.some((p) => !staying.has(p.key)) ? '绿色部分将关闭。' : ''}` : `现在占 ${fmtMb(sum(boot))}，其中 ${sections.can.length} 个可以关。`}
        actions={
          <label className="field w-[220px]">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜程序或公司名" aria-label="搜索开机启动程序" />
          </label>
        }
      >
        {changed && (
          <div className="wide">
            <Strip parts={boot.map((p) => ({ key: p.key, name: p.name, value: p.mb, hi: !staying.has(p.key) }))} max={span} label="现在开机启动程序占用的内存" />
          </div>
        )}
      </Banner>
      {q && can.length + keep.length + services.length + off.length === 0 && (
        <section className="tile">
          <Empty icon={<Search />} title={`没找到“${query}”`} />
        </section>
      )}
      {section(`可以关的（${can.length}）`, '关掉后要用时手动打开，软件不会卸载。', can)}
      {section(`建议保留的（${keep.length}）`, '关掉可能影响远程控制、同步、外设或安全。', keep)}
      {services.length > 0 && (
        <section className="tile">
          <button className="sfold" onClick={() => setShowServices((v) => !v)} aria-expanded={servicesOpen} disabled={Boolean(q)}>
            <span className="grow">
              <h2>软件和驱动的后台服务（{services.length}）</h2>
              <span className="sm mut">一共占 {fmtMb(serviceMb)}，一般不用动。</span>
            </span>
            {servicesOpen ? <ChevronDown /> : <ChevronRight />}
          </button>
          {servicesOpen && <ul className="list">{services.map(row)}</ul>}
        </section>
      )}
      {off.length > 0
        ? section(`已经关掉的（${off.length}）`, '', off)
        : !q && (
            <section className="tile">
              <h2>已经关掉的</h2>
              <Empty icon={<Power />}>
                <p>还没有关掉任何程序。</p>
              </Empty>
            </section>
          )}
    </div>
  );
};
