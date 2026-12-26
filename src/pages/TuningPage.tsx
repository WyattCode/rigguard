import React from 'react';
import { Lock } from 'lucide-react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Head } from '../components/Top';
import { Cols, Row, Section, Switch } from '../components/ui';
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
    title: t.id === 'x3d_balanced_lock' ? '切回 Windows 平衡电源方案' : isRevert ? `还原系统默认：${t.name}` : `启用台式机优化：${t.name}`,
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
  const tuned = list.filter((t) => t.isOptimized).length;
  const hw = report.hardware;

  return (
    <>
      <Head
        title="性能优化"
        sub={
          <>
            已优化 {tuned} / {list.length} 项。拨动开关后，确认了才会改。
            <span className="block">{[shortHardware(hw.cpuName), shortHardware(hw.gpuName), `${Math.round(hw.totalRamGb)} GB 内存`].filter(Boolean).join(' · ')}</span>
          </>
        }
      />
      <Cols
        left={[
          <Section key="list" title="省电和休眠">
            {list.map((t) => {
              const action = actionFor(t);
              const queued = selectedActions.has(action.id);
              return (
                <Row
                  key={t.id}
                  name={t.name}
                  sub={queued ? `${t.isOptimized ? '将还原' : '将优化'}，确认后才会改` : t.description}
                  warn={queued}
                  value={t.isOptimized ? '已优化' : <small>未优化</small>}
                  control={
                    t.locked ? (
                      <span className="lk" title="受保护，不会改动">
                        <Lock aria-label="受保护" />
                      </span>
                    ) : (
                      <Switch on={queued ? !t.isOptimized : t.isOptimized} label={t.name} onClick={() => onToggleAction(action)} />
                    )
                  }
                >
                  <p>
                    {t.description}。现在：{t.currentValueLabel}。
                  </p>
                  {!t.locked && <p>代价：{t.sideEffect}</p>}
                  {!t.locked && <p>撤销：{t.rollbackHint}</p>}
                </Row>
              );
            })}
          </Section>
        ]}
        right={[
          <Section key="never" title="不会改动的设置" note="有的工具靠关它们提速">
            {UNTOUCHED.map(([n, why]) => (
              <Row key={n} wrap name={n} sub={why} icon={<span className="ico"><Lock /></span>} />
            ))}
          </Section>
        ]}
      />
    </>
  );
};
