import React, { useState } from 'react';
import { ChevronDown, ChevronUp, CircleCheck, Lock, Pause, Play, Plus, Shield, TriangleAlert, X } from 'lucide-react';
import type { ActionItem, BackgroundApp, FocusState, SealedTargetStatus, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction, blockToAction } from '../lib/actions';
import { ownerOf } from '../lib/diagnose';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { ProcessRanking } from '../components/ProcessRanking';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Banner, QueueButton, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  config: UserConfig | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onUpdateWhitelist: (nextList: string[]) => void;
  focus: FocusState;
  onFocusStart: () => void;
  onFocusStop: () => void;
  onUpdateFocusList: (nextList: string[]) => void;
}

export const ServicesPage: React.FC<Props> = ({ report, config, selectedActions, onToggleAction, onUpdateWhitelist, focus, onFocusStart, onFocusStop, onUpdateFocusList }) => {
  const [newWhite, setNewWhite] = useState('');
  const [showClean, setShowClean] = useState(false);
  useProgramIcons([...(report?.apps ?? []), ...(report?.sealedTargets ?? [])].map((a) => a.iconPath || ''));
  if (!report) return null;

  const blocked = report.sealedTargets.filter((t) => t.blocked);
  // Only the ones actually running: something already switched off needs no blocking.
  const openTargets = report.sealedTargets.filter((t) => !t.blocked && !t.isClean);
  const dirty = blocked.filter((t) => !t.isClean);
  const quiet = blocked.filter((t) => t.isClean);
  const focusList = config?.focusList ?? [];
  const toggleFocus = (name: string) => onUpdateFocusList(focusList.includes(name) ? focusList.filter((n) => n !== name) : [...focusList, name]);
  const labelOf = (name: string) => report.processes.find((p) => p.name === name)?.label ?? name;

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
    return (
      <li key={a.key} className="stack">
        <div className="row">
          <ProgramIcon name={a.label} path={a.iconPath} />
          <h3 className="grow truncate">
            {a.label} <span className="sm mut font-normal">{isApp && a.publisher !== a.label ? a.publisher : ''}</span>
          </h3>
          {a.memMb >= 1 && <b className="num">{fmtMb(a.memMb)}</b>}
          {queueButton(blockToAction(a), '拦住', a.label)}
        </div>
        <div className="under">
          <p className="sm mut">
            {a.runningCount ? `正在运行 ${a.runningCount} 个进程` : '现在没在运行'}
            {ways ? `，靠 ${ways}启动` : ''}
          </p>
          {isApp && <p className={a.about ? 'sm' : 'sm mut'}>{a.about || UNKNOWN_PROGRAM}</p>}
          {!isApp && <p className="sm mut">{a.sideEffect}</p>}
          {isApp && a.caution && <p className="sm warnt">{a.caution}</p>}
        </div>
      </li>
    );
  };

  return (
    <div className="tg two-col">
      {report.anomalies.length === 0 ? (
        <Banner
          title="没有异常"
        />
      ) : (
        report.anomalies.map((an) => {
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
          return (
            <section key={an.id} className="tile alarm full">
              <div className="row">
                <TriangleAlert className="badt" aria-label="需要注意" />
                <h2 className="grow">{an.title}</h2>
              </div>
              <div className="row wrap between">
                <div className="grow min-w-[260px]">
                  <p>{an.description}</p>
                  <p className="sm mut">{fixed ? (row?.isProtected ? '受保护，iGuard 不会结束它。' : '系统进程，不能结束。重启电脑通常能恢复。') : block ? `拦住后不再自己启动。${block.impactNote}` : an.sideEffect}</p>
                </div>
                <div className="row wrap">
                  {block && <QueueButton queued={selectedActions.has(block.id)} idle="拦住" undo="取消拦住" label={`拦住 ${an.label}`} onClick={() => choose(block, end)} />}
                  {!fixed && (
                    <QueueButton
                      queued={selectedActions.has(end.id)}
                      idle={!kill ? '再次拦住' : block ? '只结束这一次' : '结束'}
                      undo="取消"
                      label={`${kill ? '结束' : '再次拦住'} ${an.label}`}
                      onClick={() => choose(end, block)}
                    />
                  )}
                  {kill && (
                    <button className="btn plain" onClick={() => addWhitelist(an.processName)}>
                      不再提醒
                    </button>
                  )}
                </div>
              </div>
            </section>
          );
        })
      )}

      <div className="col">
        <ProcessRanking processes={report.processes} focusList={focusList} selectedActions={selectedActions} onToggleAction={onToggleAction} onToggleFocus={toggleFocus} />
      </div>

      <div className="col">
        <section className="tile">
          <div>
            <h2>可以拦住的后台程序</h2>
          </div>
          {openTargets.length + report.apps.length > 0 ? (
            <ul className="list">{[...openTargets, ...report.apps].map(candidate)}</ul>
          ) : (
            <p className="mut">没有可拦的程序。</p>
          )}
          {blocked.length > 0 && (
            <>
              <h3>已经拦住的</h3>
              <ul className="list">
                {dirty.map((t) => (
                  <li key={t.key} className="stack">
                    <div className="row">
                      <h3 className="grow">
                        {t.label} {t.hasWindow ? <span className="tag ml-1">你正开着</span> : <span className="tag warn ml-1">又在运行 {t.runningCount}</span>}
                      </h3>
                      {!t.hasWindow && queueButton({ id: `seal_${t.key}`, kind: 'seal_target', title: `禁止后台运行：${t.label}`, impactNote: t.sideEffect, rollbackNote: t.rollbackHint, requiresAdmin: true, payload: { targetKey: t.key } }, '再次拦住', t.label)}
                    </div>
                    <p className="sm mut">{t.sideEffect}</p>
                  </li>
                ))}
                {showClean &&
                  quiet.map((t) => (
                    <li key={t.key}>
                      <div className="grow">
                        <h3>{t.label}</h3>
                        <p className="sm mut">{t.sideEffect}</p>
                      </div>
                      <span className="tag ok">已拦住</span>
                    </li>
                  ))}
              </ul>
              {quiet.length > 0 && (
                <button className="btn" onClick={() => setShowClean((v) => !v)} aria-expanded={showClean}>
                  {showClean ? '收起' : `${quiet.length} 个已拦住、没再运行`}
                  {showClean ? <ChevronUp /> : <ChevronDown />}
                </button>
              )}
              <p className="sm mut">在「更改记录」恢复。</p>
            </>
          )}
        </section>

        <section className={`tile${focus.active ? ' lead' : ''}`}>
          <div className="title">
            <h2>{focus.active ? '专注模式进行中' : '专注模式'}</h2>
            {focus.active ? (
              <button className="btn pri" onClick={onFocusStop}>
                <Play />
                结束专注，全部恢复
              </button>
            ) : (
              <button className="btn" onClick={onFocusStart} disabled={focusList.length === 0}>
                <Pause />
                开始专注
              </button>
            )}
          </div>
          <p className="sm">
            {focus.active
              ? `已暂停 ${focus.paused.length} 个进程。结束后它们会全部恢复。`
              : '暂停名单里的程序，结束后恢复。暂停期间它们没有响应。'}
          </p>
          {focusList.length > 0 ? (
            <div className="chips">
              {focusList.map((n) => (
                <span key={n} className="chip">
                  {labelOf(n)}
                  <button onClick={() => toggleFocus(n)} aria-label={`从专注名单移除 ${labelOf(n)}`}>
                    <X />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="sm mut">名单是空的。在排行里点开一个程序，选“专注时暂停”。</p>
          )}
        </section>

        <section className="tile">
          <h2>受保护的程序</h2>
          <ul className="list">
            {report.protectedItems.map((p) => (
              <li key={p.id}>
                {p.lockedSystem ? <Lock /> : <Shield />}
                <div className="grow">
                  <h3>{p.label}</h3>
                  <p className="sm mut">{p.reason}</p>
                </div>
                <span className={`tag${p.isRunning ? ' ok' : ''}`}>{p.isRunning ? '在线' : '未运行'}</span>
              </li>
            ))}
          </ul>
        </section>

        {config && (
          <section className="tile">
            <div>
              <h2>白名单</h2>
              <p className="sm mut">名单里的程序占用再高也不提醒；你自己加的，体检也不会建议关它的开机启动。iGuard 预先放了一些常见软件，可以删。</p>
            </div>
            <div className="chips">
              {config.whitelistProcesses.map((w) => (
                <span key={w} className="chip">
                  {w}
                  <button onClick={() => onUpdateWhitelist(config.whitelistProcesses.filter((x) => x !== w))} aria-label={`从白名单移除 ${w}`}>
                    <X />
                  </button>
                </span>
              ))}
              {config.whitelistProcesses.length === 0 && <p className="sm mut">白名单是空的。</p>}
            </div>
            <div className="row wrap">
              <label className="field grow min-w-[150px]">
                <Plus />
                <input
                  value={newWhite}
                  onChange={(e) => setNewWhite(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addWhitelist(newWhite)}
                  placeholder="输入程序名…"
                  aria-label="要加入白名单的程序名"
                />
              </label>
              <button className="btn" onClick={() => addWhitelist(newWhite)} disabled={!newWhite.trim() || listed(newWhite)}>
                {listed(newWhite) ? '已在名单里' : '加入白名单'}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
