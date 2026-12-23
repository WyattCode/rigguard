import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Switch } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

function actionFor(t: TuningItem): ActionItem {
  const isRevert = t.isOptimized && !t.locked;
  return {
    id: `tuning_${t.id}`,
    kind: 'set_tuning',
    title: t.id === 'x3d_balanced_lock' ? '切回 Windows 平衡电源方案' : isRevert ? `还原系统默认：${t.name}` : `启用台式机优化：${t.name}`,
    impactNote: t.sideEffect,
    rollbackNote: t.rollbackHint,
    requiresAdmin: true,
    payload: { tuningId: t.id, value: isRevert ? 1 : t.targetValue }
  };
}

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;
  const list = report.tunings;
  const tuned = list.filter((t) => t.isOptimized).length;

  return (
    <div className="col">
      <section className="tile">
        <div>
          <h2>
            {list.length} 项设置里，现在调好了 {tuned} 项
          </h2>
          <p className="sm mut">每一项都写明了代价。拨动开关只是加入待执行，确认后才改；不喜欢再拨回来。</p>
        </div>
        <span className="pips" aria-hidden="true">
          {list.map((t) => (
            <i key={t.id} className={t.isOptimized ? 'hi' : undefined} />
          ))}
        </span>
      </section>
      <div className="tg tunes">
        {list.map((t) => {
          const action = actionFor(t);
          const queued = selectedActions.has(action.id);
          const target = queued ? !t.isOptimized : t.isOptimized;
          return (
            <section key={t.id} className={`tile tn${queued ? ' lead' : ''}`}>
              <div>
                <h2>{t.name}</h2>
                <p>{t.description}</p>
                <p className="sm mut mt-1">现在：{t.currentValueLabel}</p>
              </div>
              <p className="sm warnt">代价：{t.sideEffect}</p>
              <p className="sm mut">撤回：{t.rollbackHint}</p>
              <div className="row between">
                {t.locked ? (
                  <span className="tag">
                    <Lock />
                    已锁定
                  </span>
                ) : (
                  <>
                    <b className={queued ? 'acct' : t.isOptimized ? undefined : 'mut'}>{queued ? (t.isOptimized ? '将还原' : '将优化') : t.isOptimized ? '已优化' : '未优化'}</b>
                    <Switch on={target} label={t.name} title={t.isOptimized ? '点击排队还原默认' : '点击排队开启优化'} onClick={() => onToggleAction(action)} />
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <section className="tile">
        <h2>我们不会碰的设置</h2>
        <p className="sm mut">不改电源计划（保证处理器正常调度）· 不关闭 SysMain 和系统安全隔离 · 不改网卡和网络代理设置。</p>
      </section>
    </div>
  );
};
