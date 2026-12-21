import type { ActionItem, AnomalyItem } from '../../electron/engine/types';

/**
 * Turns a live anomaly into the queueable action the executor understands.
 * Shared by the overview and the process page so both build identical ids/payloads.
 */
export function anomalyToAction(an: AnomalyItem): ActionItem {
  if (an.actionKind === 'seal_target') {
    return {
      id: an.id,
      kind: 'seal_target',
      title: `重新禁止后台运行：${an.title.replace('已拦住的程序又在运行：', '')}`,
      impactNote: an.sideEffect,
      rollbackNote: an.rollbackHint,
      requiresAdmin: true,
      payload: { targetKey: an.targetKey }
    };
  }
  return {
    id: an.id,
    kind: 'kill_process',
    title: `结束异常进程：${an.processName} (${an.metricText})`,
    impactNote: an.sideEffect,
    rollbackNote: an.rollbackHint,
    requiresAdmin: false,
    payload: { processName: an.processName }
  };
}
