import React from 'react';
import { Cpu, Lock, MemoryStick, Monitor } from 'lucide-react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Top } from '../components/Top';
import { Cols, Row, Section, Switch } from '../components/ui';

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

const UNTOUCHED = ['SysMain', '系统安全隔离', '网卡设置', '代理设置'];

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;
  const list = report.tunings;
  const tuned = list.filter((t) => t.isOptimized).length;
  const hw = report.hardware;

  return (
    <>
      <Top
        title={`已优化 ${tuned} / ${list.length} 项`}
        sub="拨动开关后，确认了才会改。"
        gauge={{ value: String(tuned), unit: `/ ${list.length} 项`, share: list.length > 0 ? tuned / list.length : 0, label: '已优化' }}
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
          <Section key="pc" title="这台电脑">
            <Row name={hw.cpuName} sub="处理器" icon={<span className="ico"><Cpu /></span>} />
            <Row name={hw.gpuName} sub="显卡" icon={<span className="ico"><Monitor /></span>} />
            <Row name={`${Math.round(hw.totalRamGb)} GB`} sub="内存" icon={<span className="ico"><MemoryStick /></span>} />
          </Section>,
          <Section key="never" title="不会改动的设置">
            {UNTOUCHED.map((n) => (
              <Row key={n} name={n} icon={<span className="ico"><Lock /></span>} />
            ))}
          </Section>
        ]}
      />
    </>
  );
};
