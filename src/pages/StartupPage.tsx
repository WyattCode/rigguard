import React, { useContext, useState } from 'react';
import { Search } from 'lucide-react';
import type { ActionItem, StartupItem, SystemScanReport } from '../../electron/engine/types';
import { startupToAction, STARTUP_SOURCE_LABEL } from '../lib/actions';
import { UNKNOWN_PROGRAM, type PageId } from '../lib/labels';
import { bootPrograms, ignoredKeys, leftAlone, type Prefs } from '../lib/diagnose';
import { isFixed, startSections, type StartRow } from '../lib/startupGroups';
import { aboutWhen, ifItStops, madeBy } from '../lib/text';
import { Head } from '../components/Head';
import { Row, Section, Settling, Switch, memBar, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  prefs: Prefs;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  /** Suggest a program again; it may be on the list under several keys. */
  onUnignore: (keys: string[], name: string) => void;
  onOpen: (page: PageId) => void;
}

/** The program a start command runs, without its quotes and arguments; the full command stays in the tooltip. */
const programPath = (cmd: string) => (cmd.match(/^"([^"]+)"/)?.[1] ?? cmd.match(/^.*?\.exe\b/i)?.[0] ?? cmd).replace(/(?<!^)\\{2,}/g, '\\');
const entryName = (i: StartupItem) => i.name.slice(i.name.lastIndexOf('\\') + 1) || i.label;

export const StartupPage: React.FC<Props> = ({ report, prefs, selectedActions, onToggleAction, onUnignore, onOpen }) => {
  const [query, setQuery] = useState('');
  const [showServices, setShowServices] = useState(false);
  if (!report) return null;

  const queued = (i: StartupItem) => selectedActions.has(startupToAction(i).id);
  const willBeOn = (i: StartupItem) => (queued(i) ? !i.enabled : i.enabled);
  const sections = startSections(report.startup, leftAlone(report, prefs));
  const settling = useContext(Settling);
  const q = query.trim().toLowerCase();
  const hit = (r: StartRow) => !q || [r.name, r.publisher, ...r.items.flatMap((i) => [i.label, i.name, i.command])].join(' ').toLowerCase().includes(q);
  const [can, mine, keep, fixed, services, off] = [sections.can, sections.mine, sections.keep, sections.fixed, sections.services, sections.off].map((l) => l.filter(hit));
  // What no longer starts by itself has no bar: open now or not, it says nothing about startup, and it would shrink the others.
  const biggest = Math.max(1, ...can.concat(mine, keep, fixed, showServices || q ? services : []).map((r) => r.mb));
  const serviceMb = services.reduce((a, r) => a + r.mb, 0);

  // Counted the same way as the home page: programs, with services left out.
  const boot = bootPrograms(report);
  const next = bootPrograms({ ...report, startup: report.startup.map((i) => ({ ...i, enabled: willBeOn(i) })) });
  const sum = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);
  const staying = new Set(next.map((p) => p.key));
  const changed = next.length !== boot.length || boot.some((p) => !staying.has(p.key));
  /** The row's switch moves all of the program's own entries to the same side. */
  const flip = (r: StartRow, on: boolean) => {
    for (const i of r.main) if (willBeOn(i) !== on) onToggleAction(startupToAction(i));
  };

  const row = (r: StartRow) => {
    const on = r.main.some(willBeOn);
    const pending = r.main.filter(queued).length;
    // With several entries, changing one of them need not change the program as a whole.
    const change = pending === 0 ? '' : `${on === r.main.some((i) => i.enabled) ? `将更改 ${pending} 项` : on ? '将开启' : '将关闭'}，待应用`;
    const listed = r.leftover && (report.apps.some((a) => `${r.key}\\`.startsWith(`${a.folder.toLowerCase()}\\`)) || report.sealedTargets.some((t) => t.startupEntries?.some((e) => r.items.some((i) => i.id === e.id))));
    const warn = Boolean(change || r.leftover || (r.caution && !r.about && !r.locked));
    return (
      <Row
        key={r.key}
        name={r.name}
        off={!r.locked && !on}
        queued={pending > 0}
        sub={change || (r.leftover ? listed ? '已关闭，但仍在后台运行，展开可处理' : '已关闭，但仍在后台运行' : r.about ? ifItStops(r.about, '关闭自启后') : r.locked ? '' : r.caution || (r.publisher && madeBy(r.publisher)))}
        warn={warn}
        bar={sections.off.includes(r) ? 0 : memBar(r.mb, biggest)}
        value={r.mb >= 1 ? fmtMb(r.mb) : r.running || r.runningUnknown ? '' : <small>未运行</small>}
        control={r.locked ? <span className="lk">受保护</span> : <Switch on={on} disabled={settling} label={`${r.name} 开机启动`} onClick={() => flip(r, !on)} />}
      >
        <p>{r.about ? aboutWhen(r.about, '关闭自启后') : UNKNOWN_PROGRAM}</p>
        {r.caution && !r.about && <p className="warnt">{r.caution}</p>}
        <ul>
          {r.items.map((i) => (
            <li key={i.id}>
              <div className="t2">
                <p>
                  {entryName(i)}
                  <span className="mut">
                    ，{STARTUP_SOURCE_LABEL[i.source]}
                    {i.requiresAdmin ? '，更改需要管理员权限' : ''}
                    {i.enabled ? '' : '，已关闭'}
                    {queued(i) && r.items.length > 1 ? (i.enabled ? '，将关闭' : '，将开启') : ''}
                  </span>
                </p>
                <p className="mut" title={i.command}>
                  {programPath(i.command)}
                </p>
              </div>
              {/* The row's own switch covers a program with a single entry; a protected one keeps its services too. */}
              {!isFixed(i) && (!r.locked || !i.enabled) && !(r.main.length === 1 && r.main[0] === i) && (
                <Switch on={willBeOn(i)} label={`${entryName(i)} 开机启动`} onClick={() => onToggleAction(startupToAction(i))} />
              )}
            </li>
          ))}
        </ul>
        {listed && (
          <button className="btn" onClick={() => onOpen('services')} aria-label={`在后台程序中处理 ${r.name}`}>
            在后台程序中处理
          </button>
        )}
        {sections.mine.includes(r) && (
          <button className="btn" onClick={() => onUnignore(ignoredKeys(report, prefs, r.key), r.name)} aria-label={`恢复对 ${r.name} 的建议`}>
            恢复建议
          </button>
        )}
      </Row>
    );
  };

  const section = (title: string, note: string, rows: StartRow[]) =>
    rows.length > 0 && (
      <Section key={title} title={title} note={note}>
        {rows.map(row)}
      </Section>
    );

  if (!report.startupRead)
    return (
      <Head
        bad
        title="未读取到开机启动项"
        sub="请返回首页重新体检。"
        actions={
          <button className="btn pri big" onClick={() => onOpen('overview')}>
            返回首页
          </button>
        }
      />
    );

  const servicesOpen = showServices || Boolean(q);
  const found = can.length + mine.length + keep.length + fixed.length + services.length + off.length;
  return (
    <>
      <Head
        title="开机启动"
        sub={
          changed
            ? settling
              ? '处理完成，正在重新体检。'
              : `应用后 ${next.length} 个程序开机启动，当前 ${boot.length} 个。`
            : `${boot.length} 个程序，当前占用 ${fmtMb(sum(boot))} 内存${sections.can.length > 0 ? `，其中 ${sections.can.length} 个可关闭` : ''}。`
        }
        actions={
          <label className="field">
            <Search />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索程序或发布者" aria-label="搜索开机启动程序" />
          </label>
        }
      />
      {q && found === 0 && <p className="none">未找到“{query}”</p>}
      {section('可关闭的程序', `${can.length} 个，关闭后可手动打开`, can)}
      {section('不再建议的程序', `${mine.length} 个，体检时不提示`, mine)}
      {section('建议保留的程序', `${keep.length} 个，关闭可能影响使用`, keep)}
      {section('受保护的程序', `${fixed.length} 个，不可关闭`, fixed)}
      {section('已关闭的程序', `${off.length} 个，包括在其他位置关闭的`, off)}
      {services.length > 0 && (
        <Section
          title="后台服务"
          note={`${services.length} 个，占用 ${fmtMb(serviceMb)} 内存，建议保持默认`}
          right={
            !q && (
              <button className="btn" onClick={() => setShowServices((v) => !v)} aria-expanded={servicesOpen}>
                {servicesOpen ? '收起' : '展开'}
              </button>
            )
          }
        >
          {servicesOpen ? services.map(row) : undefined}
        </Section>
      )}
    </>
  );
};
