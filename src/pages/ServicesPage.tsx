import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Plus, X } from 'lucide-react';
import type { ActionItem, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction, blockToAction } from '../lib/actions';
import { ProcessRanking, fmtMb } from '../components/ProcessRanking';
import type { FocusState } from '../../electron/engine/types';
import { PAGE_LABEL } from '../lib/labels';
import { PageHead, SectionTitle, Mark, btnSmall, checkbox, panel } from '../components/ui';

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

export const ServicesPage: React.FC<Props> = ({
  report,
  config,
  selectedActions,
  onToggleAction,
  onUpdateWhitelist,
  focus,
  onFocusStart,
  onFocusStop,
  onUpdateFocusList
}) => {
  const [newWhite, setNewWhite] = useState('');
  const [showClean, setShowClean] = useState(false);
  if (!report) return null;

  const blockedTargets = report.sealedTargets.filter((t) => t.blocked);
  // Only the ones actually running: something already switched off needs no blocking.
  const openTargets = report.sealedTargets.filter((t) => !t.blocked && !t.isClean);
  const dirtyTargets = blockedTargets.filter((t) => !t.isClean);
  const cleanTargets = blockedTargets.filter((t) => t.isClean);
  const focusList = config?.focusList ?? [];
  const toggleFocus = (name: string) =>
    onUpdateFocusList(focusList.includes(name) ? focusList.filter((n) => n !== name) : [...focusList, name]);

  const candidate = (action: ActionItem, title: string, sub: string, note: string | undefined, idx: number) => (
    <label key={action.id} className={`px-[18px] py-3 flex items-start gap-3.5 cursor-pointer hover:bg-hover ${idx > 0 ? 'border-t border-line' : ''} ${selectedActions.has(action.id) ? 'bg-hover' : ''}`}>
      <input type="checkbox" checked={selectedActions.has(action.id)} onChange={() => onToggleAction(action)} aria-label={`选择：${action.title}`} className={`${checkbox} mt-0.5`} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold truncate">{title}</div>
        <div className="text-[13px] text-mute">{sub}</div>
        {note && <Mark kind="warn">{note}</Mark>}
      </div>
    </label>
  );

  const addWhitelist = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || !config) return;
    if (config.whitelistProcesses.some((w) => w.toLowerCase() === trimmed.toLowerCase())) return;
    onUpdateWhitelist([...config.whitelistProcesses, trimmed]);
    setNewWhite('');
  };

  const removeWhitelist = (name: string) => {
    if (!config) return;
    onUpdateWhitelist(config.whitelistProcesses.filter((w) => w !== name));
  };

  return (
    <div className="space-y-6 pb-2">
      <PageHead
        compact
        title={PAGE_LABEL.services}
        desc={`找出偷偷占用资源的后台程序并拦住它们。某个程序占用超过 ${config?.handleLeakThreshold.toLocaleString() ?? 15000} 个系统句柄，或 CPU 持续高于 ${config?.cpuSpikeThresholdPct ?? 12}% 时，会在这里提醒你。`}
      />

      {/* Live anomalies */}
      <section>
        <SectionTitle aside={`${report.anomalies.length} 项`}>现在有问题的程序</SectionTitle>
        <div className={`${panel} overflow-hidden`}>
          {report.anomalies.length === 0 ? (
            <div className="px-[18px] py-3.5">
              <Mark kind="ok">没有发现偷偷占用资源的程序，后台很安静。</Mark>
            </div>
          ) : (
            report.anomalies.map((an, idx) => {
              const action = anomalyToAction(an);
              const checked = selectedActions.has(action.id);
              return (
                <div
                  key={an.id}
                  className={`px-[18px] py-3.5 flex items-start gap-3.5 ${idx > 0 ? 'border-t border-line' : ''} ${
                    checked ? 'bg-hover' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleAction(action)}
                    aria-label={`选择：${action.title}`}
                    className={`${checkbox} mt-0.5`}
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{an.title}</span>
                      <div className="flex items-center gap-3">
                        <Mark kind={an.severity === 'high' ? 'warn' : 'info'}>{an.metricText}</Mark>
                        {an.actionKind === 'kill_process' && (
                          <button onClick={() => addWhitelist(an.processName)} className={btnSmall}>
                            加入白名单
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[13px] text-mute">{an.description}</p>
                    <p className="text-[13px] text-warn">副作用：{an.sideEffect}</p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      <ProcessRanking
        processes={report.processes}
        focusList={focusList}
        selectedActions={selectedActions}
        onToggleAction={onToggleAction}
        onToggleFocus={toggleFocus}
      />

      <section>
        <SectionTitle aside={focus.active ? `已暂停 ${focus.paused.length} 个进程` : `名单里 ${focusList.length} 个`}>专注模式</SectionTitle>
        <div className={`${panel} px-[18px] py-3.5 flex flex-wrap items-center justify-between gap-3`}>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] text-mute">
              玩游戏或赶工时，暂时冻结名单里的程序；结束后原样恢复，不会关掉它们。暂停期间这些程序没有响应。
            </div>
            <div className="mt-1.5 text-[13px]">
              {focusList.length ? focusList.join('、') : '名单还是空的：在上面的排行里点“专注时暂停”。'}
            </div>
          </div>
          {focus.active ? (
            <button onClick={onFocusStop} className={btnSmall}>结束专注，全部恢复</button>
          ) : (
            <button onClick={onFocusStart} disabled={focusList.length === 0} className={btnSmall}>开始专注</button>
          )}
        </div>
      </section>

      {(report.apps.length > 0 || openTargets.length > 0) && (
        <section>
          <SectionTitle aside={`${report.apps.length + openTargets.length} 个`}>会自己在后台启动的程序 · 勾选后可拦住</SectionTitle>
          <div className={`${panel} overflow-hidden`}>
            {openTargets.map((t, i) => candidate(blockToAction(t), t.label, t.sideEffect, undefined, i))}
            {report.apps.map((a, i) => {
              const ways = [
                a.serviceNames.length ? `${a.serviceNames.length} 个服务` : '',
                a.taskNames.length ? `${a.taskNames.length} 个计划任务` : '',
                a.startupIds.length ? `${a.startupIds.length} 个启动项` : ''
              ].filter(Boolean).join('、');
              const now = a.runningCount ? `正在运行 ${a.runningCount} 个进程，占用 ${fmtMb(a.memMb)}` : '当前没在运行';
              return candidate(blockToAction(a), a.publisher && a.publisher !== a.label ? `${a.label} · ${a.publisher}` : a.label, `${now} · 靠 ${ways} 启动`, a.caution, i + openTargets.length);
            })}
          </div>
        </section>
      )}

      {/* Blocked targets: rows that need action stay in view, clean ones fold into one summary row */}
      {blockedTargets.length > 0 && <section>
        <SectionTitle aside={`${cleanTargets.length} / ${blockedTargets.length} 个没再运行`}>已拦住的后台程序</SectionTitle>
        <div className={`${panel} overflow-hidden`}>
          {dirtyTargets.map((st, idx) => {
            const action: ActionItem = {
              id: `seal_${st.key}`,
              kind: 'seal_target',
              title: `禁止后台运行：${st.label}`,
              impactNote: st.sideEffect,
              rollbackNote: st.rollbackHint,
              requiresAdmin: true,
              payload: { targetKey: st.key }
            };
            const checked = selectedActions.has(action.id);
            return (
              <div
                key={st.key}
                className={`px-[18px] py-3 flex items-start justify-between gap-4 ${idx > 0 ? 'border-t border-line' : ''} ${
                  checked ? 'bg-hover' : ''
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleAction(action)}
                    aria-label={`选择：禁止 ${st.label} 后台运行`}
                    className={`${checkbox} mt-0.5`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{st.label}</div>
                    <div className="text-[13px] text-mute leading-relaxed">{st.sideEffect}</div>
                  </div>
                </div>
                <Mark kind="warn">又在运行 {st.runningCount}</Mark>
              </div>
            );
          })}

          {cleanTargets.length > 0 && (
            <>
              <button
                onClick={() => setShowClean((v) => !v)}
                aria-expanded={showClean}
                className={`w-full px-[18px] py-3 flex items-center justify-between gap-3 text-left hover:bg-hover transition cursor-pointer ${
                  dirtyTargets.length > 0 ? 'border-t border-line' : ''
                }`}
              >
                <Mark kind="ok">
                  {dirtyTargets.length === 0 ? `已拦住的 ${cleanTargets.length} 个程序都没再运行` : `另外 ${cleanTargets.length} 个已拦住的程序没再运行`}
                </Mark>
                <span className="inline-flex items-center gap-1 text-[13px] text-mute">
                  {showClean ? '收起' : '查看明细'}
                  {showClean ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </span>
              </button>
              {showClean &&
                cleanTargets.map((st) => (
                  <div key={st.key} className="px-[18px] py-3 flex items-start justify-between gap-4 border-t border-line">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{st.label}</div>
                      <div className="text-[13px] text-mute leading-relaxed">{st.sideEffect}</div>
                    </div>
                    <Mark kind="ok">已拦住</Mark>
                  </div>
                ))}
            </>
          )}
        </div>
      </section>}

      {/* Protected core + whitelist */}
      <section>
        <SectionTitle>不会被动的程序与白名单</SectionTitle>
        <div className={`${panel} overflow-hidden grid grid-cols-1 md:grid-cols-2`}>
          {report.protectedItems.map((pi, idx) => (
            <div
              key={pi.id}
              className={`px-[18px] py-3 space-y-1 border-line ${idx > 0 ? 'border-t' : ''} ${
                idx === 1 ? 'md:border-t-0' : ''
              } ${idx % 2 === 1 ? 'md:border-l' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold flex items-center gap-1.5 truncate">
                  {pi.lockedSystem && <Lock className="w-3.5 h-3.5 text-mute shrink-0" aria-label="系统锁定" />}
                  {pi.label}
                </span>
                {pi.isRunning ? <Mark kind="ok">在线</Mark> : <Mark kind="dim">未运行</Mark>}
              </div>
              <p className="text-[13px] text-mute leading-snug">{pi.reason}</p>
            </div>
          ))}
        </div>

        {config && (
          <div className="pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-mute">白名单：这些程序占用高时不再提醒你</span>
              <div className="flex items-center gap-2">
                <input
                  value={newWhite}
                  onChange={(e) => setNewWhite(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addWhitelist(newWhite)}
                  placeholder="输入程序名…"
                  aria-label="添加白名单程序名"
                  className="h-8 px-3 rounded-[5px] text-[13px] bg-card border border-mute/70 text-fg placeholder:text-mute outline-none focus:border-accent focus-visible:!outline-none w-44 font-mono"
                />
                <button onClick={() => addWhitelist(newWhite)} className={btnSmall}>
                  <Plus className="w-3.5 h-3.5" /> 添加
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {config.whitelistProcesses.map((w) => (
                <span
                  key={w}
                  className="inline-flex items-center gap-1 pl-3 pr-1 h-7 rounded-[5px] text-xs font-mono border border-line bg-card text-fg"
                >
                  {w}
                  <button
                    onClick={() => removeWhitelist(w)}
                    className="w-5 h-5 rounded flex items-center justify-center text-mute hover:text-warn hover:bg-sel transition cursor-pointer"
                    aria-label={`移除 ${w}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
