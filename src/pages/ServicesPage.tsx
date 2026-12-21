import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Plus, X } from 'lucide-react';
import type { ActionItem, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { anomalyToAction } from '../lib/actions';
import { PageHead, SectionTitle, Mark, btnSmall, checkbox, panel } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  config: UserConfig | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onUpdateWhitelist: (nextList: string[]) => void;
}

export const ServicesPage: React.FC<Props> = ({
  report,
  config,
  selectedActions,
  onToggleAction,
  onUpdateWhitelist
}) => {
  const [newWhite, setNewWhite] = useState('');
  const [showClean, setShowClean] = useState(false);
  if (!report) return null;

  const dirtyTargets = report.sealedTargets.filter((t) => !t.isClean);
  const cleanTargets = report.sealedTargets.filter((t) => t.isClean);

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
        title="进程与封印"
        desc={`句柄泄漏阈值 ≥ ${config?.handleLeakThreshold.toLocaleString() ?? 15000} · 实时 CPU 波动阈值 ≥ ${config?.cpuSpikeThresholdPct ?? 12}%`}
      />

      {/* Live anomalies */}
      <section>
        <SectionTitle aside={`${report.anomalies.length} 项`}>当前异常 / 复活检测</SectionTitle>
        <div className={`${panel} overflow-hidden`}>
          {report.anomalies.length === 0 ? (
            <div className="px-[18px] py-3.5">
              <Mark kind="ok">未检测到句柄泄漏、高占用偷跑进程或封印目标复活，后台处于静谧稳态。</Mark>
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

      {/* Sealed targets: rows that need action stay in view, clean ones fold into one summary row */}
      <section>
        <SectionTitle aside={`${cleanTargets.length} / ${report.sealedTargets.length} 干净`}>已配置封印规则</SectionTitle>
        <div className={`${panel} overflow-hidden`}>
          {dirtyTargets.map((st, idx) => {
            const action: ActionItem = {
              id: `seal_${st.key}`,
              kind: 'seal_target',
              title: `封印后台目标：${st.label}`,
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
                    aria-label={`选择：封印 ${st.label}`}
                    className={`${checkbox} mt-0.5`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{st.label}</div>
                    <div className="text-[13px] text-mute leading-relaxed">{st.sideEffect}</div>
                  </div>
                </div>
                <Mark kind="warn">活跃 {st.runningCount}</Mark>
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
                  {dirtyTargets.length === 0 ? `全部 ${cleanTargets.length} 项封印目标保持干净` : `另外 ${cleanTargets.length} 项保持干净`}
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
                    <Mark kind="ok">0 复活</Mark>
                  </div>
                ))}
            </>
          )}
        </div>
      </section>

      {/* Protected core + whitelist */}
      <section>
        <SectionTitle>核心业务保护与进程白名单</SectionTitle>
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
              <span className="text-[13px] text-mute">告警豁免白名单（不触发 CPU / 句柄提醒）</span>
              <div className="flex items-center gap-2">
                <input
                  value={newWhite}
                  onChange={(e) => setNewWhite(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addWhitelist(newWhite)}
                  placeholder="添加进程名…"
                  aria-label="添加白名单进程名"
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
