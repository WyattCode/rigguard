import React, { useState } from 'react';
import { Lock, Plus, X } from 'lucide-react';
import type { ActionItem, SystemScanReport, UserConfig } from '../../electron/engine/types';
import { PageHead, SectionTitle, Mark, btnSmall, checkbox } from '../components/ui';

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
    <div className="space-y-8">
      <PageHead
        index="01"
        kicker="进程与封印"
        title="盯住会复活的东西"
        desc={`句柄泄漏阈值 ≥ ${config?.handleLeakThreshold.toLocaleString() ?? 15000} · 实时 CPU 波动阈值 ≥ ${config?.cpuSpikeThresholdPct ?? 12}%`}
      />

      {/* Live anomalies */}
      <section>
        <SectionTitle tone={report.anomalies.length > 0 ? 'ember' : 'lime'} aside={`${report.anomalies.length} 项`}>
          当前异常 / 复活检测
        </SectionTitle>
        {report.anomalies.length === 0 ? (
          <div className="border-t border-rule py-5 text-sm">
            <Mark kind="ok">未检测到句柄泄漏、高占用偷跑进程或封印目标复活，后台处于静谧稳态。</Mark>
          </div>
        ) : (
          <div className="border-b border-rule">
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
                <div key={an.id} className={`border-t border-rule py-4 flex items-start gap-4 ${checked ? 'bg-raised' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleAction(action)}
                    aria-label={`选择：${action.title}`}
                    className={`${checkbox} mt-1 ml-1`}
                  />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-base font-bold">{an.title}</span>
                      <div className="flex items-center gap-3">
                        <Mark kind={an.severity === 'high' ? 'warn' : 'info'}>{an.metricText}</Mark>
                        {an.actionKind === 'kill_process' && (
                          <button onClick={() => addWhitelist(an.processName)} className={btnSmall}>
                            加入白名单
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-sm text-dim">{an.description}</p>
                    <p className="text-sm text-ember">副作用：{an.sideEffect}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Sealed targets */}
      <section>
        <SectionTitle aside={`${report.sealedTargets.filter((t) => t.isClean).length} / ${report.sealedTargets.length} 干净`}>
          已配置封印规则
        </SectionTitle>
        <div className="border-b border-rule">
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
              <div key={st.key} className={`border-t border-rule py-3.5 flex items-start justify-between gap-4 ${checked ? 'bg-raised' : ''}`}>
                <div className="flex items-start gap-4 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={st.isClean}
                    onChange={() => onToggleAction(action)}
                    aria-label={`选择：封印 ${st.label}`}
                    className={`${checkbox} mt-0.5 ml-1`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{st.label}</div>
                    <div className="text-[13px] text-dim leading-relaxed">{st.sideEffect}</div>
                  </div>
                </div>
                {st.isClean ? <Mark kind="ok">0 复活</Mark> : <Mark kind="warn">活跃 {st.runningCount}</Mark>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Protected core + whitelist */}
      <section>
        <SectionTitle tone="lime">核心业务保护与进程白名单</SectionTitle>
        <div className="grid grid-cols-1 md:grid-cols-2 border-t border-l border-rule">
          {report.protectedItems.map((pi) => (
            <div key={pi.id} className="border-r border-b border-rule p-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold flex items-center gap-1.5 truncate">
                  {pi.lockedSystem && <Lock className="w-3.5 h-3.5 text-lime shrink-0" aria-label="系统锁定" />}
                  {pi.label}
                </span>
                {pi.isRunning ? <Mark kind="ok">在线</Mark> : <Mark kind="dim">未运行</Mark>}
              </div>
              <p className="text-[13px] text-dim leading-snug">{pi.reason}</p>
            </div>
          ))}
        </div>

        {config && (
          <div className="pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-dim">告警豁免白名单（不触发 CPU / 句柄提醒）</span>
              <div className="flex items-center gap-2">
                <input
                  value={newWhite}
                  onChange={(e) => setNewWhite(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addWhitelist(newWhite)}
                  placeholder="添加进程名…"
                  aria-label="添加白名单进程名"
                  className="h-9 px-4 rounded-full text-sm bg-transparent border border-paper/30 text-paper placeholder:text-dim outline-none focus:border-lime w-44 font-mono"
                />
                <button onClick={() => addWhitelist(newWhite)} className={`${btnSmall} !h-9 !px-4`}>
                  <Plus className="w-3.5 h-3.5" /> 添加
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {config.whitelistProcesses.map((w) => (
                <span
                  key={w}
                  className="inline-flex items-center gap-1.5 pl-3 pr-1.5 h-8 rounded-full text-xs font-mono border border-rule text-paper"
                >
                  {w}
                  <button
                    onClick={() => removeWhitelist(w)}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-dim hover:text-ember transition cursor-pointer"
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
