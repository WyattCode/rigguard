import React, { useState } from 'react';
import type { ActionItem, SystemScanReport, TuningItem } from '../../electron/engine/types';
import { Head } from '../components/Head';
import { QueueButton, Row, Section } from '../components/ui';
import { useRoom } from '../components/useRoom';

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
    title: t.id === 'x3d_balanced_lock' ? '切换到 Windows 平衡电源计划' : isRevert ? `恢复 ${t.name}` : `关闭 ${t.name}`,
    impactNote: t.sideEffect,
    rollbackNote: t.rollbackHint,
    requiresAdmin: true,
    payload: { tuningId: t.id, value: isRevert ? 1 : t.targetValue }
  };
}

/** Recommended and not done yet; the home page counts them the same way. */
export const toTune = (list: TuningItem[]) => list.filter((t) => !t.isOptimized && !t.optional);

/** Settings some speed-up tools change. iSweep leaves them alone, and says why. */
const UNTOUCHED: [string, string][] = [
  ['SysMain', 'Windows 预加载服务，关闭后常用程序启动变慢'],
  ['系统安全隔离', '关闭后安全防护减弱，部分游戏的反作弊程序会拒绝运行'],
  ['网卡设置', '设置错误会导致断网或网速下降'],
  ['代理设置', '修改后可能无法联网']
];

export const TuningPage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  // Open where the window has room for all of it, closed where it would push the page into scrolling.
  const [asked, setAsked] = useState<boolean | null>(null);
  const showUntouched = useRoom() >= UNTOUCHED.length ? asked !== false : asked === true;
  if (!report) return null;
  const open = toTune(report.tunings);
  const others = report.tunings.filter((t) => !open.includes(t));

  const row = (t: TuningItem) => {
    const action = actionFor(t);
    const queued = selectedActions.has(action.id);
    // The Windows feature is what is named, so the button says what happens to it; a switch read as "off" while it was on.
    const verb = t.isOptimized ? '恢复' : t.id === 'x3d_balanced_lock' ? '切换到平衡' : '关闭';
    return (
      <Row
        key={t.id}
        name={t.name}
        sub={queued ? `将${verb}，待应用` : t.description}
        warn={queued}
        value={t.isOptimized ? <small>{t.currentValueLabel}</small> : t.currentValueLabel}
        control={
          t.locked ? (
            <span className="lk">无需调整</span>
          ) : (
            <QueueButton queued={queued} idle={verb} undo="取消" label={`${queued ? '取消' : ''}${verb} ${t.name}`} onClick={() => { setAsked(showUntouched); onToggleAction(action); }} />
          )
        }
      >
        {!t.locked && (
          <>
            <p>影响：{t.sideEffect}</p>
            <p>撤销：{t.rollbackHint}</p>
          </>
        )}
      </Row>
    );
  };

  return (
    <>
      <Head title="性能优化" sub={open.length > 0 ? `${open.length} 项建议调整。` : '没有建议调整的项目。'} />
      {open.length > 0 && <Section title="建议调整的设置">{open.map(row)}</Section>}
      {others.length > 0 && <Section title={open.length > 0 ? '其他设置' : '电源和启动设置'}>{others.map(row)}</Section>}
      <Section
        title="不会更改的设置"
        note={`${UNTOUCHED.length} 项，部分优化工具会关闭这些项目`}
        right={
          <button className="btn" onClick={() => setAsked(!showUntouched)} aria-expanded={showUntouched}>
            {showUntouched ? '收起' : '展开'}
          </button>
        }
      >
        {showUntouched ? UNTOUCHED.map(([n, why]) => <Row key={n} wrap name={n} sub={why} />) : undefined}
      </Section>
    </>
  );
};
