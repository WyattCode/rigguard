import React, { useState } from 'react';
import { Shield, Lock, Plus, X, CheckCircle2 } from 'lucide-react';
import type { ActionItem, SystemScanReport, UserConfig } from '../../electron/engine/types';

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
  if (!report) return null;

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
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-white">进程监测与防复活封印</h2>
        <p className="text-xs text-[#94a3b8]">
          句柄泄漏阈值 ≥ {config?.handleLeakThreshold.toLocaleString() ?? 15000} · 实时 CPU 波动阈值 ≥ {config?.cpuSpikeThresholdPct ?? 12}%
        </p>
      </div>

      {/* Section 1: Live Anomalies */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#94a3b8] px-1">
          当前异常 / 复活检测（{report.anomalies.length}）
        </div>
        {report.anomalies.length === 0 ? (
          <div className="mica-panel rounded-2xl px-4 py-3.5 flex items-center gap-3 text-xs text-[#34d399]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>未检测到句柄泄漏、高占用偷跑进程或封印目标复活，系统后台处于静谧稳态。</span>
          </div>
        ) : (
          <div className="mica-panel rounded-2xl divide-y divide-white/[0.08]">
            {report.anomalies.map((an) => {
              const action: ActionItem =
                an.actionKind === 'seal_target'
                  ? {
                      id: an.id,
                      kind: 'seal_target',
                      title: `重新封印：${an.title.replace('已封印目标重新活跃：', '')}`,
                      impactNote: an.sideEffect,
                      rollbackNote: an.rollbackHint,
                      requiresAdmin: true,
                      payload: { targetKey: an.targetKey }
                    }
                  : {
                      id: an.id,
                      kind: 'kill_process',
                      title: `结束异常进程：${an.processName} (${an.metricText})`,
                      impactNote: an.sideEffect,
                      rollbackNote: an.rollbackHint,
                      requiresAdmin: false,
                      payload: { processName: an.processName }
                    };
              const checked = selectedActions.has(action.id);
              return (
                <div key={an.id} className="p-4 flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleAction(action)}
                    className="mt-1 accent-[#38bdf8] cursor-pointer"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-white">{an.title}</span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-mono ${
                            an.severity === 'high'
                              ? 'bg-[#fb7185]/15 text-[#fb7185]'
                              : 'bg-[#fbbf24]/15 text-[#fbbf24]'
                          }`}
                        >
                          {an.metricText}
                        </span>
                        {an.actionKind === 'kill_process' && (
                          <button
                            onClick={() => addWhitelist(an.processName)}
                            className="px-2 py-0.5 rounded-md text-[11px] mica-panel mica-hover text-[#cbd5e1]"
                          >
                            加入白名单
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-[#94a3b8]">{an.description}</p>
                    <p className="text-xs text-[#fbbf24]/90">副作用前置告知：{an.sideEffect}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Sealed Targets Grouped List */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#94a3b8] px-1">已配置封印规则（7 组）</div>
        <div className="mica-panel rounded-2xl divide-y divide-white/[0.08]">
          {report.sealedTargets.map((st) => {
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
              <div key={st.key} className="px-4 py-3 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={st.isClean}
                    onChange={() => onToggleAction(action)}
                    className="mt-1 accent-[#38bdf8] cursor-pointer disabled:opacity-25"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-medium text-white truncate">{st.label}</div>
                    <div className="text-xs text-[#94a3b8] leading-relaxed">{st.sideEffect}</div>
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                    st.isClean ? 'bg-[#34d399]/15 text-[#34d399]' : 'bg-[#fb7185]/15 text-[#fb7185]'
                  }`}
                >
                  {st.isClean ? '0 复活' : `活跃 ${st.runningCount}`}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 3: Protected Core & Whitelist */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#94a3b8] px-1 flex items-center gap-1.5">
          <Shield className="w-3.5 h-3.5 text-[#34d399]" />
          核心业务保护与进程白名单
        </div>
        <div className="mica-panel rounded-2xl p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {report.protectedItems.map((pi) => (
              <div key={pi.id} className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1 truncate">
                    {pi.lockedSystem && <Lock className="w-3 h-3 text-[#38bdf8] shrink-0" />}
                    {pi.label}
                  </span>
                  <span className={`text-[11px] font-mono ${pi.isRunning ? 'text-[#34d399]' : 'text-[#64748b]'}`}>
                    {pi.isRunning ? '在线' : '未运行'}
                  </span>
                </div>
                <p className="text-[11px] text-[#94a3b8] leading-snug">{pi.reason}</p>
              </div>
            ))}
          </div>

          {config && (
            <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#94a3b8]">告警豁免白名单（不触发 CPU/句柄提醒）</span>
                <div className="flex items-center gap-1.5">
                  <input
                    value={newWhite}
                    onChange={(e) => setNewWhite(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && addWhitelist(newWhite)}
                    placeholder="添加进程名..."
                    className="px-2.5 py-1 rounded-lg text-xs bg-white/[0.04] border border-white/10 text-white placeholder:text-[#64748b] outline-none focus:border-[#38bdf8] w-40"
                  />
                  <button
                    onClick={() => addWhitelist(newWhite)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs mica-panel mica-hover text-white"
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {config.whitelistProcesses.map((w) => (
                  <span
                    key={w}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono bg-white/[0.04] border border-white/[0.08] text-[#cbd5e1]"
                  >
                    {w}
                    <button onClick={() => removeWhitelist(w)} className="text-[#64748b] hover:text-[#fb7185] transition">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
