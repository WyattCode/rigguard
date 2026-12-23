import React, { useState } from 'react';
import { ChevronDown, ChevronUp, CircleCheck, Lock, Pause, Play, Plus, Shield, TriangleAlert, X } from 'lucide-react';
import type { ActionItem, BackgroundApp, FocusState, SealedTargetStatus, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction, blockToAction } from '../lib/actions';
import { ProcessRanking } from '../components/ProcessRanking';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Bar, QueueButton, fmtMb } from '../components/ui';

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

  const addWhitelist = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || !config) return;
    if (config.whitelistProcesses.some((w) => w.toLowerCase() === trimmed.toLowerCase())) return;
    onUpdateWhitelist([...config.whitelistProcesses, trimmed]);
    setNewWhite('');
  };

  const memMax = Math.max(1, ...report.apps.map((a) => a.memMb), ...openTargets.map((t) => t.memMb)) * 1.25;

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
        </div>
        {a.memMb > 0 && (
          <div className="my-1.5">
            <Bar value={a.memMb} max={memMax} hi />
          </div>
        )}
        <p className="sm">
          {a.runningCount ? `正在运行 ${a.runningCount} 个进程，占 ${fmtMb(a.memMb)} 内存` : '现在没在运行'}
          {ways ? `（靠 ${ways} 启动）` : ''}
        </p>
        {!isApp && <p className="sm mut">{a.sideEffect}</p>}
        {isApp && a.caution && <p className="sm warnt">{a.caution}</p>}
        <div className="mt-2">{queueButton(blockToAction(a), '拦住（待确认）', a.label)}</div>
      </li>
    );
  };

  return (
    <div className="tg two-col">
      {report.anomalies.length === 0 ? (
        <section className="tile lead full">
          <div className="row">
            <CircleCheck className="acct" />
            <h2>没有异常</h2>
          </div>
          <p>
            后台没有发现偷偷占用资源的程序。某个程序占用超过 {config?.handleLeakThreshold.toLocaleString() ?? '15,000'} 个系统句柄，或 CPU 持续高于 {config?.cpuSpikeThresholdPct ?? 12}% 时，会在这里提醒你。
          </p>
        </section>
      ) : (
        report.anomalies.map((an) => (
          <section key={an.id} className="tile alarm full">
            <div className="row wrap">
              <span className="tag bad">
                <TriangleAlert />
                需要注意
              </span>
              <h2 className="grow">{an.title}</h2>
              <b className="num badt">{an.metricText}</b>
            </div>
            <div className="row wrap between">
              <div className="grow min-w-[260px]">
                <p>{an.description}</p>
                <p className="sm mut">处理的影响：{an.sideEffect}</p>
              </div>
              <div className="row wrap">
                {queueButton(anomalyToAction(an), an.actionKind === 'kill_process' ? '结束它（待确认）' : '再次拦住（待确认）', an.title)}
                {an.actionKind === 'kill_process' && (
                  <button className="btn plain" onClick={() => addWhitelist(an.processName)}>
                    不再提醒
                  </button>
                )}
              </div>
            </div>
          </section>
        ))
      )}

      <div className="col">
        <ProcessRanking processes={report.processes} focusList={focusList} selectedActions={selectedActions} onToggleAction={onToggleAction} onToggleFocus={toggleFocus} />

        {config && (
          <section className="tile">
            <div>
              <h2>白名单</h2>
              <p className="sm mut">这些程序占用高时不再提醒你。</p>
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
              <button className="btn" onClick={() => addWhitelist(newWhite)}>
                加入白名单
              </button>
            </div>
          </section>
        )}
      </div>

      <div className="col">
        <section className="tile">
          <div>
            <h2>可以拦住的后台程序</h2>
            <p className="sm mut">会自己在后台启动。薄荷条是能空出来的内存。</p>
          </div>
          {openTargets.length + report.apps.length > 0 ? (
            <ul className="list">{[...openTargets, ...report.apps].map(candidate)}</ul>
          ) : (
            <p className="mut">能拦的都拦住了。</p>
          )}
          {blocked.length > 0 && (
            <>
              <h3>已经拦住的</h3>
              <ul className="list">
                {dirty.map((t) => (
                  <li key={t.key} className="stack">
                    <div className="row between">
                      <h3>{t.label}</h3>
                      <span className="tag warn">又在运行 {t.runningCount}</span>
                    </div>
                    <p className="sm mut">{t.sideEffect}</p>
                    <div className="mt-2">
                      {queueButton({ id: `seal_${t.key}`, kind: 'seal_target', title: `禁止后台运行：${t.label}`, impactNote: t.sideEffect, rollbackNote: t.rollbackHint, requiresAdmin: true, payload: { targetKey: t.key } }, '再次拦住（待确认）', t.label)}
                    </div>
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
              <p className="sm mut">想恢复，去“更改记录”。</p>
            </>
          )}
        </section>

        <section className={`tile${focus.active ? ' lead' : ''}`}>
          <h2>{focus.active ? '专注模式进行中' : '专注模式'}</h2>
          <p className="sm">
            {focus.active
              ? `已暂停 ${focus.paused.length} 个进程。结束后它们会全部恢复。`
              : '打游戏或赶工时，暂时冻结名单里的程序，结束后原样恢复，不会关掉它们。暂停期间这些程序没有响应。'}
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
            <p className="sm mut">名单是空的。在排行里点“专注时暂停”添加。</p>
          )}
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
        </section>

        <section className="tile">
          <h2>不会动的程序</h2>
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
      </div>
    </div>
  );
};
