import React from 'react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Head } from '../components/Head';
import { QueueButton, Row, Section } from '../components/ui';
import { shortHardware } from '../lib/text';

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
    title: t.id === 'x3d_balanced_lock' ? '切回 Windows 平衡电源方案' : isRevert ? `恢复 ${t.name}` : `关掉 ${t.name}`,
    impactNote: t.sideEffect,
    rollbackNote: t.rollbackHint,
    requiresAdmin: true,
    payload: { tuningId: t.id, value: isRevert ? 1 : t.targetValue }
  };
}

/** Settings some speed-up tools change. iGuard leaves them alone, and says why. */
const UNTOUCHED: [string, string][] = [
  ['SysMain', 'Windows 的预加载服务，关掉后常用程序打开变慢'],
  ['系统安全隔离', '关掉后防病毒变弱，部分游戏的反作弊会拒绝运行'],
  ['网卡设置', '改错了会断网或变慢'],
  ['代理设置', '改了可能上不了网']
];

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;
  const list = report.tunings;
  const open = list.filter((t) => !t.isOptimized).length;
  const hw = report.hardware;

  return (
    <>
      <Head
        title="性能优化"
        sub={
          <>
            {open > 0 ? `${open} 项建议调整，确认后才会改。` : '都已经调好了。'}
            <span className="block">{[shortHardware(hw.cpuName), shortHardware(hw.gpuName), `${Math.round(hw.totalRamGb)} GB 内存`].filter(Boolean).join(' · ')}</span>
          </>
        }
      />
          <Section title="省电和休眠">
            {list.map((t) => {
              const action = actionFor(t);
              const queued = selectedActions.has(action.id);
              // The Windows feature is what is named, so the button says what happens to it; a switch read as "off" while it was on.
              const verb = t.isOptimized ? '恢复' : t.id === 'x3d_balanced_lock' ? '切回平衡' : '关掉';
              return (
                <Row
                  key={t.id}
                  name={t.name}
                  sub={queued ? `将${verb}，确认后才会改` : t.description}
                  warn={queued}
                  value={t.isOptimized ? <small>{t.currentValueLabel}</small> : t.currentValueLabel}
                  control={
                    t.locked ? (
                      <span className="lk">受保护</span>
                    ) : (
                      <QueueButton queued={queued} idle={verb} undo="取消" label={`${queued ? '取消' : ''}${verb} ${t.name}`} onClick={() => onToggleAction(action)} />
                    )
                  }
                >
                  <p>{t.description}。</p>
                  {!t.locked && <p>代价：{t.sideEffect}</p>}
                  {!t.locked && <p>撤销：{t.rollbackHint}</p>}
                </Row>
              );
            })}
          </Section>
          <Section title="不会改动的设置" note="有的工具靠关它们提速">
            {UNTOUCHED.map(([n, why]) => (
              <Row key={n} wrap name={n} sub={why} />
            ))}
          </Section>
    </>
  );
};
