import React, { useEffect, useState } from 'react';
import { Pause, Play, Shield, TriangleAlert, X } from 'lucide-react';
import type { ActionItem, AnomalyItem, BackgroundApp, FocusState, SealedTargetStatus, LiveSample, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction, blockToAction } from '../lib/actions';
import { ownerOf } from '../lib/diagnose';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { leftAlone, shouldKeep, type Prefs } from '../lib/diagnose';
import { ifItStops } from '../lib/text';
import { ProcessRanking } from '../components/ProcessRanking';
import { Head } from '../components/Head';
import { QueueButton, Row, Section, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  config: UserConfig | null;
  prefs: Prefs;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onUpdateWhitelist: (nextList: string[]) => void;
  focus: FocusState;
  onFocusStart: () => void;
  onFocusStop: () => void;
  onUpdateFocusList: (nextList: string[]) => void;
}

export const ServicesPage: React.FC<Props> = ({ report, config, prefs, selectedActions, onToggleAction, onUpdateWhitelist, focus, onFocusStart, onFocusStop, onUpdateFocusList }) => {
  const [newWhite, setNewWhite] = useState('');
  const [showClean, setShowClean] = useState(false);
  const [showIdle, setShowIdle] = useState(false);
  const [showBetter, setShowBetter] = useState(false);
  const [live, setLive] = useState<LiveSample | null>(null);
  // A new check is newer than the last look.
  useEffect(() => setLive(null), [report]);
  if (!report) return null;

  const blocked = report.sealedTargets.filter((t) => t.blocked);
  // Only the ones actually running: something already switched off needs no blocking.
  const openTargets = report.sealedTargets.filter((t) => !t.blocked && !t.isClean);
  const dirty = blocked.filter((t) => !t.isClean);
  const quiet = blocked.filter((t) => t.isClean);
  const focusList = config?.focusList ?? [];
  const toggleFocus = (name: string) => onUpdateFocusList(focusList.includes(name) ? focusList.filter((n) => n !== name) : [...focusList, name]);

  const listed = (name: string) => Boolean(config?.whitelistProcesses.some((w) => w.toLowerCase() === name.trim().toLowerCase()));
  const addWhitelist = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || !config) return;
    if (listed(trimmed)) return;
    onUpdateWhitelist([...config.whitelistProcesses, trimmed]);
    setNewWhite('');
  };

  const queueButton = (action: ActionItem, idle: string, name: string) => {
    const queued = selectedActions.has(action.id);
    return <QueueButton queued={queued} idle={idle} undo="取消" label={`${queued ? '取消' : idle} ${name}`} onClick={() => onToggleAction(action)} />;
  };

  const candidate = (a: BackgroundApp | SealedTargetStatus) => {
    const isApp = 'folder' in a;
    const ways = isApp
      ? [a.serviceNames.length && `${a.serviceNames.length} 个服务`, a.taskNames.length && `${a.taskNames.length} 个计划任务`, a.startupIds.length && `${a.startupIds.length} 个启动项`].filter(Boolean).join('、')
      : '';
    const action = blockToAction(a);
    const queued = selectedActions.has(action.id);
    const about = isApp ? a.about : undefined;
    return (
      <Row
        key={a.key}
        name={a.label}
        sub={queued ? '将拦住，确认后才会改' : isApp ? a.caution || (about ? ifItStops(about) : a.publisher !== a.label && a.publisher) : (a.brief ?? a.sideEffect.replace(/。$/, ''))}
        warn={queued || Boolean(isApp && a.caution)}
        queued={queued}
        bar={a.memMb / biggest}
        value={a.memMb >= 1 ? fmtMb(a.memMb) : <small>{a.runningCount ? '很小' : '没在运行'}</small>}
        control={queueButton(action, '拦住', a.label)}
      >
        <p>{isApp ? about || UNKNOWN_PROGRAM : a.sideEffect}</p>
        {isApp && a.caution && <p className="warnt">{a.caution}</p>}
        {isApp && a.publisher && a.publisher !== a.label && <p className="mut">公司：{a.publisher}</p>}
        <p className="mut">
          {a.runningCount ? `正在运行 ${a.runningCount} 个进程` : '现在没在运行'}
          {ways ? `，靠 ${ways}启动` : ''}。
        </p>
      </Row>
    );
  };

  const again = (t: SealedTargetStatus) =>
    queueButton({ id: `seal_${t.key}`, kind: 'seal_target', title: `禁止后台运行：${t.label}`, impactNote: t.sideEffect, rollbackNote: t.rollbackHint, requiresAdmin: true, payload: { targetKey: t.key } }, '再次拦住', t.label);

  /** What one alert says and what can be done about it, for the headline or for a row. */
  const alarm = (an: AnomalyItem, big: boolean) => {
    const kill = an.actionKind === 'kill_process';
    const row = report.processes.find((p) => p.name === an.processName);
    const fixed = kill && Boolean(row?.isSystem || row?.isProtected);
    const end = anomalyToAction(an);
    const owner = kill && !fixed ? ownerOf(an.processName, report) : undefined;
    const block = owner && blockToAction(owner);
    // Blocking ends it as well, so only one of the two is ever on the list.
    const choose = (pick: ActionItem, other?: ActionItem) => {
      if (other && selectedActions.has(other.id)) onToggleAction(other);
      onToggleAction(pick);
    };
    return {
      note: fixed ? (row?.isProtected ? '受保护，iGuard 不会结束它。' : '系统进程，不能结束。重启电脑通常能恢复。') : block ? `拦住后不再自己启动。${block.impactNote}` : an.sideEffect,
      buttons: (
        <>
          {block && <QueueButton big={big} main={big} icon={big && <Shield />} queued={selectedActions.has(block.id)} idle="拦住它" undo="取消拦住" label={`拦住 ${an.label}`} onClick={() => choose(block, end)} />}
          {!fixed && (
            <QueueButton
              big={big}
              main={big && !block}
              queued={selectedActions.has(end.id)}
              idle={!kill ? '再次拦住' : block ? '只结束这一次' : '结束它'}
              undo={kill ? '取消结束' : '取消'}
              label={`${kill ? '结束' : '再次拦住'} ${an.label}`}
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
  const asked = (a: BackgroundApp | SealedTargetStatus) => alone.has('folder' in a ? a.folder.toLowerCase() : `builtin:${a.key}`);
  const offered = [...openTargets, ...report.apps.filter((a) => !stay(a))].sort((a, b) => b.memMb - a.memMb);
  const candidates = offered.filter((a) => !asked(a));
  // "Don't suggest this again" holds here too.
  const mine = offered.filter(asked);
  // Drivers, input methods and the like: possible to block, but not something to offer first.
  const better = report.apps.filter(stay).sort((a, b) => b.memMb - a.memMb);
  const betterShown = showBetter ? better : better.filter((a) => selectedActions.has(blockToAction(a).id));
  const idle = candidates.filter((a) => !a.runningCount && !selectedActions.has(blockToAction(a).id));
  // One scale for the whole page, or 36 MB in one card is drawn as long as 900 MB in the next.
  const biggest = Math.max(1, ...[...candidates, ...mine, ...betterShown, ...(live?.processes ?? report.processes)].map((a) => a.memMb));
  const shown = showIdle ? candidates : candidates.filter((a) => !idle.includes(a));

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
            `没有异常。${busiest ? `占内存最多的是${/^[\x00-\x7f]/.test(busiest.label) ? ' ' : ''}${busiest.label}。` : ''}`
          )
        }
        actions={lead?.buttons}
      />
      {others.length > 0 && (
            <Section title={`另外 ${others.length} 个异常`}>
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
      <Section
            title="可以拦住的"
            note="拦住后不再自己启动"
            right={
              idle.length > 0 && (
                <button className="btn" onClick={() => setShowIdle((v) => !v)} aria-expanded={showIdle}>
                  {showIdle ? '收起' : `另外 ${idle.length} 个没在运行`}
                </button>
              )
            }
          >
            {shown.length > 0 ? shown.map(candidate) : <Row name={candidates.length > 0 ? '现在没有在后台运行的' : '没有可拦的程序'} />}
          </Section>
      {mine.length > 0 && (
        <Section title="你选择保留的" note={`${mine.length} 个，体检不再建议拦`}>
          {mine.map(candidate)}
        </Section>
      )}
      {better.length > 0 && (
        <Section
          title="建议保留的"
          note={`${better.length} 个，拦住可能影响使用`}
          right={
            <button className="btn" onClick={() => setShowBetter((v) => !v)} aria-expanded={showBetter}>
              {showBetter ? '收起' : '展开'}
            </button>
          }
        >
          {betterShown.length > 0 ? betterShown.map(candidate) : undefined}
        </Section>
      )}
      <ProcessRanking processes={report.processes} biggest={biggest} focusList={focusList} selectedActions={selectedActions} onToggleAction={onToggleAction} onToggleFocus={toggleFocus} live={live} onLive={setLive} />
      {blocked.length > 0 && (
            <Section
              title="已经拦住的"
              note="在更改记录里恢复"
              right={
                quiet.length > 0 &&
                dirty.length > 0 && (
                  <button className="btn" onClick={() => setShowClean((v) => !v)} aria-expanded={showClean}>
                    {showClean ? '收起' : `另外 ${quiet.length} 个`}
                  </button>
                )
              }
            >
              {dirty.map((t) => (
                <Row
                  key={t.key}
                  name={t.label}
                  sub={t.hasWindow ? '你正开着它' : `又在运行，${t.runningCount} 个进程`}
                  warn={!t.hasWindow}
                  control={!t.hasWindow && again(t)}
                >
                  <p>{t.sideEffect}</p>
                </Row>
              ))}
              {(showClean || dirty.length === 0) &&
                quiet.map((t) => (
                  <Row key={t.key} name={t.label} sub="没有在运行" control={<span className="tag ok">已拦住</span>}>
                    <p>{t.sideEffect}</p>
                  </Row>
                ))}
            </Section>
          )}
      <Section
            title="专注模式"
            note={focus.active ? `已暂停 ${focus.paused.length} 个进程` : '暂停名单里的程序，结束后恢复'}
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
            {focusList.length === 0 && <Row name="名单是空的" sub="在占用排行里点开一个程序，选“专注时暂停”" />}
            {focusList.map((n) => {
              const p = report.processes.find((x) => x.name === n);
              const name = p?.label ?? n;
              return (
                <Row
                  key={n}
                  name={name}
                  sub={focus.active ? '结束专注后恢复' : '开始后没有响应，结束后恢复'}
                  control={
                    <button className="btn" onClick={() => toggleFocus(n)} aria-label={`从专注名单移出 ${name}`}>
                      移出
                    </button>
                  }
                />
              );
            })}
          </Section>
      <Section title="受保护的程序" note="不会被结束或关掉">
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
              note="占用再高也不提醒"
              after={
                <>
                  <div className="chips">
                    {config.whitelistProcesses.map((w) => (
                      <span key={w} className="chip">
                        {w}
                        <button onClick={() => onUpdateWhitelist(config.whitelistProcesses.filter((x) => x !== w))} aria-label={`从白名单移除 ${w}`}>
                          <X />
                        </button>
                      </span>
                    ))}
                    {config.whitelistProcesses.length === 0 && <p className="mut">白名单是空的。</p>}
                  </div>
                  <div className="addline">
                    <label className="field">
                      <input
                        value={newWhite}
                        onChange={(e) => setNewWhite(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addWhitelist(newWhite)}
                        placeholder="输入程序名"
                        aria-label="要加入白名单的程序名"
                      />
                    </label>
                    <button className="btn" onClick={() => addWhitelist(newWhite)} disabled={!newWhite.trim() || listed(newWhite)}>
                      {listed(newWhite) ? '已在名单里' : '加入'}
                    </button>
                  </div>
                  <p className="foot">你自己加的，体检也不会建议关它的开机启动。预先放的常见软件可以删。</p>
                </>
              }
            />
          )}
    </>
  );
};
