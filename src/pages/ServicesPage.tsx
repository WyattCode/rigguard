import React, { useEffect, useState } from 'react';
import { Pause, Play, Shield, TriangleAlert, X } from 'lucide-react';
import type { ActionItem, AnomalyItem, BackgroundApp, FocusState, SealedTargetStatus, LiveSample, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction, blockToAction } from '../lib/actions';
import { ownerOf } from '../lib/diagnose';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { ignoredKeys, leftAlone, shouldKeep, type Prefs } from '../lib/diagnose';
import { aboutWhen, ifItStops, madeBy } from '../lib/text';
import { ProcessRanking } from '../components/ProcessRanking';
import { Head } from '../components/Head';
import { QueueButton, Row, Section, fmtMb, memBar } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  config: UserConfig | null;
  prefs: Prefs;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  /** Suggest a program again; it may be on the list under several keys. */
  onUnignore: (keys: string[], name: string) => void;
  onUpdateWhitelist: (update: (current: string[]) => string[]) => void;
  focus: FocusState;
  onFocusStart: () => void;
  onFocusStop: () => void;
  onToggleFocus: (name: string) => void;
}

export const ServicesPage: React.FC<Props> = ({ report, config, prefs, selectedActions, onToggleAction, onUnignore, onUpdateWhitelist, focus, onFocusStart, onFocusStop, onToggleFocus }) => {
  const [newWhite, setNewWhite] = useState('');
  const [showClean, setShowClean] = useState(false);
  const [showIdle, setShowIdle] = useState(false);
  const [showBetter, setShowBetter] = useState(false);
  const [live, setLive] = useState<LiveSample | null>(null);
  // A new check is newer than the last look.
  useEffect(() => setLive(null), [report]);
  if (!report) return null;

  const blocked = report.sealedTargets.filter((t) => t.blocked);
  const startupLeft = (t: SealedTargetStatus) => (t.startupEntries ?? []).filter((e) => e.covered && e.enabled).length;
  // Only the ones actually running: something already switched off needs no blocking.
  const openTargets = report.sealedTargets.filter((t) => !t.blocked && !t.isClean);
  const dirty = blocked.filter((t) => !t.isClean || startupLeft(t) > 0);
  const quiet = blocked.filter((t) => t.isClean && startupLeft(t) === 0);
  const focusList = config?.focusList ?? [];

  const listed = (name: string) => Boolean(config?.whitelistProcesses.some((w) => w.toLowerCase() === name.trim().toLowerCase()));
  const addWhitelist = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || !config) return;
    if (listed(trimmed)) return;
    onUpdateWhitelist((current) => (current.some((w) => w.toLowerCase() === trimmed.toLowerCase()) ? current : [...current, trimmed]));
    setNewWhite('');
  };

  const queueButton = (action: ActionItem, idle: string, name: string) => {
    const queued = selectedActions.has(action.id);
    return <QueueButton queued={queued} idle={idle} undo="取消" label={`${queued ? '取消' : idle} ${name}`} onClick={() => onToggleAction(action)} />;
  };

  const activeNow = (a: BackgroundApp | SealedTargetStatus) => a.runningCount > 0 || (!('folder' in a) && a.activeServices.length > 0);

  const candidate = (a: BackgroundApp | SealedTargetStatus) => {
    const isApp = 'folder' in a;
    const ways = isApp
      ? [a.serviceNames.length && `${a.serviceNames.length} 个服务`, a.taskNames.length && `${a.taskNames.length} 个计划任务`, a.startupIds.length && `${a.startupIds.length} 个启动项`].filter(Boolean).join('、')
      : '';
    const action = blockToAction(a);
    const queued = selectedActions.has(action.id);
    const about = isApp ? a.about : undefined;
    const activeServices = 'folder' in a ? [] : [...new Set([...a.activeServices, ...(a.notDisabledServices ?? [])])];
    const running = activeNow(a);
    return (
      <Row
        key={a.key}
        name={a.label}
        sub={queued ? '将禁用，待应用' : isApp ? a.caution || (about ? ifItStops(about, '禁用后') : a.publisher && a.publisher !== a.label && madeBy(a.publisher)) : (a.brief ?? a.sideEffect.replace(/。$/, ''))}
        warn={queued || Boolean(isApp && a.caution)}
        queued={queued}
        bar={memBar(a.memMb, biggest)}
        value={a.memMb >= 1 ? fmtMb(a.memMb) : <small>{running ? '< 1 MB' : !isApp && (a.notDisabledServices?.length ?? 0) > 0 ? '服务未禁用' : '未运行'}</small>}
        control={queueButton(action, '禁用', a.label)}
      >
        <p>{isApp ? (about ? aboutWhen(about, '禁用后') : UNKNOWN_PROGRAM) : a.sideEffect}</p>
        {isApp && a.caution && <p className="warnt">{a.caution}</p>}
        {isApp && a.publisher && a.publisher !== a.label && <p className="mut">发布者：{a.publisher}</p>}
        <p className="mut">
          {a.runningCount ? `正在运行 ${a.runningCount} 个进程` : activeServices.length > 0 ? '服务未禁用' : '当前未运行'}
          {a.runningCount > 0 && activeServices.length > 0 ? `，服务 ${activeServices.join('、')} 未禁用` : ''}
          {ways ? `，通过 ${ways}启动` : ''}。
        </p>
        {asked(a) && (
          <button className="btn" onClick={() => onUnignore(ignoredKeys(report, prefs, keyFor(a)), a.label)} aria-label={`恢复对 ${a.label} 的建议`}>
            恢复建议
          </button>
        )}
      </Row>
    );
  };

  const again = (t: SealedTargetStatus) => queueButton(blockToAction(t), '重新禁用', t.label);

  /** What one alert says and what can be done about it, for the headline or for a row. */
  const alarm = (an: AnomalyItem, big: boolean) => {
    const kill = an.actionKind === 'kill_process';
    const matches = report.processes.filter((p) => p.name === an.processName && (!an.processPath || (p.path || p.iconPath || '').toLowerCase() === an.processPath.toLowerCase()));
    const ambiguous = kill && !an.processPath && matches.length > 1;
    const row = ambiguous ? undefined : matches[0];
    const fixed = kill && (ambiguous || Boolean(row?.isSystem || row?.isProtected));
    const end = anomalyToAction(an);
    const owner = kill && !fixed ? ownerOf(an.processName, report, an.processPath) : undefined;
    const block = owner && blockToAction(owner);
    // Blocking ends it as well, so only one of the two is ever on the list.
    const choose = (pick: ActionItem, other?: ActionItem) => {
      if (other && selectedActions.has(other.id)) onToggleAction(other);
      onToggleAction(pick);
    };
    return {
      note: fixed ? (ambiguous ? '同名进程位于不同目录或路径未知，无法安全结束。' : row?.isProtected ? '受保护，iSweep 不会结束该进程。' : '系统进程，无法结束。重启电脑通常可恢复。') : block ? `禁用后不再自动运行。${block.impactNote}` : an.sideEffect,
      buttons: (
        <>
          {block && <QueueButton big={big} main={big} icon={big && <Shield />} queued={selectedActions.has(block.id)} idle="禁用" undo="取消禁用" label={`禁用 ${an.label}`} onClick={() => choose(block, end)} />}
          {!fixed && (
            <QueueButton
              big={big}
              main={big && !block}
              queued={selectedActions.has(end.id)}
              idle={!kill ? '重新禁用' : block ? '仅结束本次运行' : '结束进程'}
              undo={kill ? '取消结束' : '取消'}
              label={`${kill ? '结束' : '重新禁用'} ${an.label}`}
              onClick={() => choose(end, block)}
            />
          )}
          {kill && (
            <button className={`btn${big ? ' big' : ''}`} onClick={() => addWhitelist(an.processName)}>
              不再提醒
            </button>
          )}
        </>
      )
    };
  };

  // The worst one is the headline.
  const [first, ...others] = [...report.anomalies].sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high'));
  const lead = first && alarm(first, true);
  const busiest = [...(live?.processes ?? report.processes)].sort((a, b) => b.memMb - a.memMb)[0];
  // What is not running takes nothing; it stays out of the way until asked for, unless it is on the to-do list.
  // Same rule as the startup page and the home page's suggestions.
  const stay = (a: BackgroundApp) => Boolean(a.caution) || shouldKeep(a.label, a.publisher, a.folder, ...a.processNames, ...a.serviceNames);
  const alone = leftAlone(report, prefs);
  const keyFor = (a: BackgroundApp | SealedTargetStatus) => ('folder' in a ? a.folder.toLowerCase() : `builtin:${a.key}`);
  const asked = (a: BackgroundApp | SealedTargetStatus) => alone.has(keyFor(a));
  const offered = [...openTargets, ...report.apps.filter((a) => !stay(a))].sort((a, b) => b.memMb - a.memMb);
  const candidates = offered.filter((a) => !asked(a));
  // "Don't suggest this again" holds here too.
  const mine = offered.filter(asked);
  // Drivers, input methods and the like: possible to block, but not something to offer first.
  const better = report.apps.filter(stay).sort((a, b) => b.memMb - a.memMb);
  const betterShown = showBetter ? better : better.filter((a) => selectedActions.has(blockToAction(a).id));
  const idle = candidates.filter((a) => !activeNow(a) && !selectedActions.has(blockToAction(a).id));
  // One scale for the whole page, or 36 MB in one card is drawn as long as 900 MB in the next.
  const biggest = Math.max(1, ...[...candidates, ...mine, ...betterShown, ...(live?.processes ?? report.processes)].map((a) => a.memMb));
  // With nothing of it running, that card is one line and the ranking comes first. What is on the to-do list does
  // not count, or a click would move the page.
  const active = candidates.some(activeNow);
  const shown = showIdle ? candidates : candidates.filter((a) => !idle.includes(a));

  const ranking = (
    <ProcessRanking processes={report.processes} biggest={biggest} focusList={focusList} selectedActions={selectedActions} onToggleAction={onToggleAction} onToggleFocus={onToggleFocus} live={live} onLive={setLive} />
  );

  return (
    <>
      <Head
        title={first ? first.title : '后台程序'}
        sub={
          first ? (
            <>
              {first.description}
              <span className="block">{lead.note}</span>
            </>
          ) : (
            `没有异常。${busiest ? `${busiest.label}${/[\x21-\x7e]$/.test(busiest.label) ? ' ' : ''}内存占用最高。` : ''}`
          )
        }
        actions={lead?.buttons}
      />
      {others.length > 0 && (
            <Section title={`其他异常 ${others.length} 个`}>
              {others.map((an) => {
                const a = alarm(an, false);
                return (
                  <Row key={an.id} wrap name={an.title} sub={an.metricText} warn icon={<span className="ico warnt"><TriangleAlert aria-label="需要注意" /></span>}>
                    <p>{an.description}</p>
                    <p>{a.note}</p>
                    {a.buttons}
                  </Row>
                );
              })}
            </Section>
          )}
      {!active && ranking}
      <Section
            title="可禁用的程序"
            note={active ? '禁用后不再自动运行' : candidates.length > 0 ? `${candidates.length} 个，均未运行` : '当前没有可禁用的程序'}
            right={
              idle.length > 0 && (
                <button className="btn" onClick={() => setShowIdle((v) => !v)} aria-expanded={showIdle}>
                  {showIdle ? '收起' : active ? `显示 ${idle.length} 个未运行` : '展开'}
                </button>
              )
            }
          >
            {shown.length > 0 ? shown.map(candidate) : undefined}
          </Section>
      {mine.length > 0 && (
        <Section title="不再建议的程序" note={`${mine.length} 个，体检时不提示`}>
          {mine.map(candidate)}
        </Section>
      )}
      {better.length > 0 && (
        <Section
          title="建议保留的程序"
          note={`${better.length} 个，禁用可能影响使用`}
          right={
            <button className="btn" onClick={() => setShowBetter((v) => !v)} aria-expanded={showBetter}>
              {showBetter ? '收起' : '展开'}
            </button>
          }
        >
          {betterShown.length > 0 ? betterShown.map(candidate) : undefined}
        </Section>
      )}
      {active && ranking}
      {blocked.length > 0 && (
            <Section
              title="已禁用的程序"
              note="可在“更改记录”中恢复"
              right={
                quiet.length > 0 &&
                dirty.length > 0 && (
                  <button className="btn" onClick={() => setShowClean((v) => !v)} aria-expanded={showClean}>
                    {showClean ? '收起' : `显示其他 ${quiet.length} 个`}
                  </button>
                )
              }
            >
              {dirty.map((t) => (
                <Row
                  key={t.key}
                  name={t.label}
                  sub={
                    t.hasWindow
                      ? '有打开的窗口'
                      : t.runningCount > 0 && (t.activeServices.length > 0 || (t.notDisabledServices?.length ?? 0) > 0)
                        ? `仍在运行，${t.runningCount} 个进程，服务 ${[...new Set([...t.activeServices, ...(t.notDisabledServices ?? [])])].join('、')}`
                        : t.runningCount > 0
                          ? `仍在运行，${t.runningCount} 个进程`
                          : t.activeServices.length > 0 || (t.notDisabledServices?.length ?? 0) > 0
                            ? `服务未禁用：${[...new Set([...t.activeServices, ...(t.notDisabledServices ?? [])])].join('、')}`
                            : `开机启动未关闭：${startupLeft(t)} 项`
                  }
                  warn={!t.hasWindow}
                  control={!t.hasWindow && again(t)}
                >
                  <p>{t.sideEffect}</p>
                </Row>
              ))}
              {(showClean || dirty.length === 0) &&
                quiet.map((t) => (
                  <Row key={t.key} name={t.label} sub="未运行" control={<span className="tag ok">已禁用</span>}>
                    <p>{t.sideEffect}</p>
                  </Row>
                ))}
            </Section>
          )}
      <Section
            title="专注模式"
            note={focus.active ? `已暂停 ${focus.paused.length} 个进程` : '暂停名单中的程序，结束后自动恢复'}
            right={
              focus.active ? (
                <button className="btn pri" onClick={onFocusStop}>
                  <Play />
                  结束专注
                </button>
              ) : (
                <button className="btn" onClick={onFocusStart} disabled={focusList.length === 0}>
                  <Pause />
                  开始专注
                </button>
              )
            }
          >
            {focusList.length === 0 && <Row name="名单为空" sub="在占用排行中展开程序，选择“专注时暂停”" />}
            {focusList.map((n) => {
              const p = report.processes.find((x) => x.name === n);
              const name = p?.label ?? n;
              return (
                <Row
                  key={n}
                  name={name}
                  sub={focus.active ? '结束专注后恢复' : '开始后暂停运行，结束后恢复'}
                  control={
                    <button className="btn" onClick={() => onToggleFocus(n)} aria-label={`从专注名单移除 ${name}`}>
                      移除
                    </button>
                  }
                />
              );
            })}
          </Section>
      <Section title="受保护的程序" note="不会被结束或禁用">
            {report.protectedItems.map((p) => (
              <Row
                key={p.id}
                name={p.label}
                sub={p.reason.replace(/。$/, '')}
                control={<span className="mut">{p.isRunning ? '运行中' : '未运行'}</span>}
              />
            ))}
          </Section>
      {config && (
            <Section
              title="白名单"
              note="占用过高时不提醒"
              after={
                <>
                  <div className="chips">
                    {config.whitelistProcesses.map((w) => (
                      <span key={w} className="chip">
                        {w}
                        <button onClick={() => onUpdateWhitelist((current) => current.filter((x) => x !== w))} aria-label={`从白名单移除 ${w}`}>
                          <X />
                        </button>
                      </span>
                    ))}
                    {config.whitelistProcesses.length === 0 && <p className="mut">白名单为空。</p>}
                  </div>
                  <div className="addline">
                    <label className="field">
                      <input
                        value={newWhite}
                        onChange={(e) => setNewWhite(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addWhitelist(newWhite)}
                        placeholder="输入进程名称"
                        aria-label="要加入白名单的程序名"
                      />
                    </label>
                    <button className="btn" onClick={() => addWhitelist(newWhite)} disabled={!newWhite.trim() || listed(newWhite)}>
                      {listed(newWhite) ? '已添加' : '添加'}
                    </button>
                  </div>
                  <p className="foot">对手动添加的程序，体检不会建议关闭其开机启动。预置的常见软件可以移除。</p>
                </>
              }
            />
          )}
    </>
  );
};
