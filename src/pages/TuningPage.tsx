import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport } from '../../electron/engine/types';
import { PageHead, Mark, Switch, panel } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;

  return (
    <div className="space-y-6 pb-2">
      <PageHead
        compact
        title="原生护栏"
        desc="点击开关即可加入变更队列（执行前先落盘快照并展示 Diff），只动 Windows 自带的开关，绝不触碰 VBS 安全边界与网络栈参数。"
      />

      <section className={`${panel} overflow-hidden`}>
        {report.tunings.map((t, idx) => {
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
            <div
              key={t.id}
              className={`px-[18px] py-4 flex items-center justify-between gap-6 ${idx > 0 ? 'border-t border-line' : ''} ${
                queued ? 'bg-hover' : ''
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  {t.locked && <Lock className="w-4 h-4 text-mute shrink-0" aria-label="已锁定" />}
                  <span className="font-semibold">{t.name}</span>
                  {t.isOptimized ? <Mark kind="ok">{t.currentValueLabel}</Mark> : <Mark kind="warn">{t.currentValueLabel}</Mark>}
                  {queued && <Mark kind="info">待执行</Mark>}
                </div>
                <p className="text-[13px] text-mute">{t.description}</p>
                <p className="text-xs text-mute">
                  {t.sideEffect.replace(/[。.]\s*$/, '')} · {t.rollbackHint}
                </p>
              </div>

              {t.locked ? (
                <span className="shrink-0 px-3 h-7 inline-flex items-center rounded-[5px] text-xs border border-line2 text-mute">
                  已锁定
                </span>
              ) : (
                <Switch
                  on={visualOn}
                  text={queued ? (visualOn ? '将优化' : '将还原') : visualOn ? '已优化' : '未优化'}
                  label={t.name}
                  title={isRevert ? '点击排队还原默认' : '点击排队开启优化'}
                  onClick={() => onToggleAction(action)}
                />
              )}
            </div>
          );
        })}
      </section>

      <section className={`${panel} px-[18px] py-4 space-y-1`}>
        <h2 className="text-sm font-semibold">刻意不做的“伪优化”</h2>
        <p className="text-[13px] text-mute leading-relaxed">
          保留 Windows 平衡计划保障 9950X3D 核心停靠 · 不关闭 SysMain 与 VBS 安全隔离 · 不触碰网卡 / Winsock / 代理链路参数。
        </p>
      </section>
    </div>
  );
};
