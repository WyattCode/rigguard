import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport } from '../../electron/engine/types';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-white">Win11 原生台式机护栏开关</h2>
        <p className="text-xs text-[#94a3b8]">
          点击开关即可加入变更队列（执行前先落盘快照并展示 Diff），绝不触碰 VBS 安全边界与网络栈参数
        </p>
      </div>

      {/* Grouped Native Toggle Settings List */}
      <div className="mica-panel rounded-2xl divide-y divide-white/[0.08]">
        {report.tunings.map((t) => {
          const isRevert = t.isOptimized && !t.locked;
          const nextValue = isRevert ? 1 : t.targetValue;
          const action: ActionItem = {
            id: `tuning_${t.id}`,
            kind: 'set_tuning',
            title:
              t.id === 'x3d_balanced_lock'
                ? '切回 Windows 平衡电源方案'
                : isRevert
                  ? `还原系统默认：${t.name}`
                  : `启用台式机优化：${t.name}`,
            impactNote: t.sideEffect,
            rollbackNote: t.rollbackHint,
            requiresAdmin: true,
            payload: { tuningId: t.id, value: nextValue }
          };
          const queued = selectedActions.has(action.id);
          const visualOn = queued ? !t.isOptimized : t.isOptimized;

          return (
            <div key={t.id} className="px-4 py-4 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {t.locked && <Lock className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />}
                  <span className="text-sm font-medium text-white">{t.name}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      t.isOptimized ? 'bg-[#34d399]/15 text-[#34d399]' : 'bg-[#fbbf24]/15 text-[#fbbf24]'
                    }`}
                  >
                    {t.currentValueLabel}
                  </span>
                  {queued && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#38bdf8]/20 text-[#38bdf8]">
                      待执行
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#94a3b8]">{t.description}</p>
                <p className="text-[11px] text-[#64748b]">{t.sideEffect} · {t.rollbackHint}</p>
              </div>

              {t.locked ? (
                <span className="shrink-0 px-3 py-1 rounded-full text-xs bg-white/[0.06] text-[#94a3b8] border border-white/10">
                  已锁定
                </span>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={visualOn}
                  onClick={() => onToggleAction(action)}
                  className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition duration-200 flex items-center cursor-pointer ${
                    visualOn ? 'bg-[#38bdf8] justify-end' : 'bg-white/15 justify-start'
                  }`}
                  title={isRevert ? '点击排队还原默认' : '点击排队开启优化'}
                >
                  <span
                    className={`w-5 h-5 rounded-full transition ${
                      visualOn ? 'bg-[#08121c]' : 'bg-[#cbd5e1]'
                    }`}
                  />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Stability Manifesto */}
      <div className="mica-panel rounded-2xl p-4 space-y-1.5 text-xs">
        <div className="font-semibold text-[#38bdf8]">稳定性优先护栏（刻意不做的“伪优化”）</div>
        <p className="text-[#94a3b8] leading-relaxed">
          保留 Windows 平衡计划保障 9950X3D 核心停靠 · 不关闭 SysMain 与 VBS 安全隔离 · 不触碰网卡 / Winsock / 代理链路参数。
        </p>
      </div>
    </div>
  );
};
