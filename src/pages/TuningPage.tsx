import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Banner, Switch } from '../components/ui';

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
      <Banner title={`已优化 ${tuned} / ${list.length} 项`} sub="拨动开关后，确认了才会改。">
        <span className="pips wide-pips" aria-hidden="true">
          {list.map((t) => (
            <i key={t.id} className={t.isOptimized ? 'hi' : undefined} />
          ))}
        </span>
      </Banner>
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
              {!t.locked && <p className="sm warnt">代价：{t.sideEffect}</p>}
              {!t.locked && <p className="sm mut">撤销：{t.rollbackHint}</p>}
              <div className="row between">
                {t.locked ? (
                  <>
                    <b className={t.isOptimized ? undefined : 'mut'}>{t.isOptimized ? '已优化' : '未优化'}</b>
                    <span className="tag">
                      <Lock />
                      受保护
                    </span>
                  </>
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
        <h2>不会改动的设置</h2>
        <p className="sm mut">电源计划、SysMain、系统安全隔离、网卡和代理设置。</p>
      </section>
    </div>
  );
};
