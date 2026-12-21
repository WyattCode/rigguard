import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport } from '../../electron/engine/types';
import { PageHead, Mark } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;

  return (
    <div className="space-y-8">
      <PageHead
        index="03"
        kicker="原生护栏"
        title="只动 Windows 自带的开关"
        desc="点击开关即可加入变更队列（执行前先落盘快照并展示 Diff），绝不触碰 VBS 安全边界与网络栈参数。"
      />

      <div className="border-b border-rule">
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
            <div key={t.id} className={`border-t border-rule py-5 flex items-center justify-between gap-6 ${queued ? 'bg-raised' : ''}`}>
              <div className="space-y-1.5 min-w-0 pl-1">
                <div className="flex flex-wrap items-center gap-3">
                  {t.locked && <Lock className="w-4 h-4 text-lime shrink-0" aria-label="已锁定" />}
                  <span className="text-lg font-bold">{t.name}</span>
                  {t.isOptimized ? <Mark kind="ok">{t.currentValueLabel}</Mark> : <Mark kind="warn">{t.currentValueLabel}</Mark>}
                  {queued && <Mark kind="info">待执行</Mark>}
                </div>
                <p className="text-sm text-dim">{t.description}</p>
                <p className="text-[13px] text-dim/80">
                  {t.sideEffect} · {t.rollbackHint}
                </p>
              </div>

              {t.locked ? (
                <span className="shrink-0 px-4 h-8 inline-flex items-center rounded-full text-xs font-bold border border-rule text-dim">
                  已锁定
                </span>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={visualOn}
                  aria-label={`${t.name}：${visualOn ? '开启' : '关闭'}`}
                  onClick={() => onToggleAction(action)}
                  title={isRevert ? '点击排队还原默认' : '点击排队开启优化'}
                  className={`shrink-0 w-14 h-8 rounded-full p-1 transition flex items-center cursor-pointer ${
                    visualOn ? 'bg-lime justify-end' : 'border-2 border-paper/50 justify-start'
                  }`}
                >
                  <span className={`w-5 h-5 rounded-full ${visualOn ? 'bg-ink' : 'bg-paper/70'}`} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="border border-rule rounded-2xl p-5 space-y-1.5">
        <div className="font-mono text-xs tracking-[0.12em] text-lime">刻意不做的“伪优化”</div>
        <p className="text-sm text-dim leading-relaxed">
          保留 Windows 平衡计划保障 9950X3D 核心停靠 · 不关闭 SysMain 与 VBS 安全隔离 · 不触碰网卡 / Winsock / 代理链路参数。
        </p>
      </div>
    </div>
  );
};
