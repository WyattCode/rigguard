import React from 'react';
import { CheckCircle2, AlertTriangle, Loader2, ChevronRight } from 'lucide-react';
import type { ActionItem, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { anomalyToAction } from '../lib/actions';
import { PageHead, SectionTitle, Mark, btnGhost, btnPrimary, checkbox, panel } from '../components/ui';

type NavTarget = 'overview' | 'services' | 'temp' | 'tuning' | 'rollback';

interface Props {
  report: SystemScanReport | null;
  snapshots: SnapshotRecord[];
  scanning: boolean;
  dailyCleaning: boolean;
  score: number;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onScan: () => void;
  onDailyClean: () => void;
  onNavigate: (page: NavTarget) => void;
}

const Stat: React.FC<{ label: string; value: string; unit: string; sub: React.ReactNode; children?: React.ReactNode }> = ({
  label,
  value,
  unit,
  sub,
  children
}) => (
  <section className={`${panel} px-[18px] py-4`}>
    <div className="text-[13px] text-mute">{label}</div>
    <div className="mt-1.5 text-[30px] leading-[1.2] font-semibold tabular-nums">
      {value}
      <span className="text-sm font-normal text-mute"> {unit}</span>
    </div>
    {children}
    <div className="mt-2.5 text-xs text-mute">{sub}</div>
  </section>
);

export const OverviewPage: React.FC<Props> = ({
  report,
  snapshots,
  scanning,
  dailyCleaning,
  score,
  selectedActions,
  onToggleAction,
  onScan,
  onDailyClean,
  onNavigate
}) => {
  const hw = report?.hardware;
  const anomalies = report?.anomalies ?? [];
  const loud = anomalies.length >= 3 || anomalies.some((a) => a.severity === 'high');
  const busy = scanning || !report;

  const safeCaches = report ? report.caches.filter((c) => c.tier === 'safe') : [];
  const protectedCaches = report ? report.caches.filter((c) => c.tier === 'protected') : [];
  const safeCleanMb = safeCaches.filter((c) => !c.requiresAdmin).reduce((a, c) => a + c.sizeMb, 0);
  const protectedGb = protectedCaches.reduce((a, c) => a + c.sizeMb, 0) / 1024;
  const cleanSealed = report ? report.sealedTargets.filter((t) => t.isClean).length : 0;
  const totalSealed = report ? report.sealedTargets.length : 0;
  const optimized = report ? report.tunings.filter((t) => t.isOptimized).length : 0;
  const totalTunings = report ? report.tunings.length : 0;
  const firstPending = report?.tunings.find((t) => !t.isOptimized);

  const latest = snapshots[0] ? new Date(snapshots[0].timestamp) : null;
  const latestText = latest
    ? `${String(latest.getMonth() + 1).padStart(2, '0')}-${String(latest.getDate()).padStart(2, '0')} ${latest
        .toLocaleTimeString('zh-CN', { hour12: false })
        .slice(0, 5)}`
    : null;

  // Status banner ------------------------------------------------------------
  let tone: 'busy' | 'ok' | 'warn' = 'ok';
  let headline = '系统状态良好';
  if (busy) {
    tone = 'busy';
    headline = scanning && report ? '正在重新体检…' : '正在体检…';
  } else if (loud) {
    tone = 'warn';
    headline = '有项目需要处理';
  }

  const detailParts: string[] = [];
  if (!busy) {
    detailParts.push(anomalies.length > 0 ? `有 ${anomalies.length} 项需要注意` : '没有需要注意的项');
    if (hw) detailParts.push(`${hw.powerSchemeName}${hw.isBalancedPlan ? '已锁定' : ''}`);
    detailParts.push(`上次体检 ${new Date(report!.timestamp).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5)}（${(report!.scanDurationMs / 1000).toFixed(1)} 秒）`);
  } else {
    detailParts.push('只读采样进程、句柄水位、封印状态与缓存体积');
  }

  const bannerIcon =
    tone === 'busy' ? (
      <Loader2 className="w-6 h-6 animate-spin" />
    ) : tone === 'warn' ? (
      <AlertTriangle className="w-6 h-6" />
    ) : (
      <CheckCircle2 className="w-6 h-6" />
    );
  const bannerCircle =
    tone === 'busy' ? 'bg-sel text-mute' : tone === 'warn' ? 'bg-warnbg text-warn' : 'bg-okbg text-ok';

  const rows: { page: NavTarget; label: string; value: string }[] = report
    ? [
        { page: 'services', label: '进程与封印', value: `${cleanSealed} / ${totalSealed} 目标干净` },
        {
          page: 'tuning',
          label: '原生护栏',
          value: `${optimized} / ${totalTunings} 已优化${firstPending ? ` · ${firstPending.name}待优化` : ''}`
        },
        { page: 'temp', label: '临时与缓存', value: `${safeCaches.length} 项安全可清 · ${protectedCaches.length} 项受保护` }
      ]
    : [];

  return (
    <div className="pb-2">
      <PageHead title="概览" />

      {/* Status banner */}
      <section className={`${panel} px-[22px] py-5 flex flex-wrap items-center gap-x-[18px] gap-y-3`}>
        <span className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${bannerCircle}`} aria-hidden="true">
          {bannerIcon}
        </span>
        <div className="flex-1 min-w-[260px]">
          <div className="text-lg font-semibold">{headline}</div>
          <div className="mt-0.5 text-sm text-mute">{detailParts.join(' · ')}</div>
        </div>
        <div className="flex items-center gap-2.5">
          <button onClick={onScan} disabled={scanning} className={btnGhost}>
            {scanning ? '体检中…' : '重新体检'}
          </button>
          <button onClick={onDailyClean} disabled={dailyCleaning || busy} className={btnPrimary}>
            {dailyCleaning ? '日清中…' : '一键日清'}
          </button>
        </div>
      </section>

      {/* Summary cards */}
      <div className="mt-3 grid grid-cols-3 gap-3">
        <Stat
          label="健康分"
          value={String(score)}
          unit="/ 100"
          sub={score >= 90 ? '各项指标都在护栏内' : score >= 75 ? '有少量可优化项' : '建议先处理下方的项目'}
        >
          <div className="mt-2.5 h-1 rounded-sm bg-track" role="img" aria-label={`健康分 ${score}，满分 100`}>
            <div className={`h-full rounded-sm ${loud ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${score}%` }} />
          </div>
        </Stat>
        <Stat
          label="可安全清理"
          value={report ? safeCleanMb.toFixed(1) : '--'}
          unit="MB"
          sub={report ? `另有 ${protectedGb.toFixed(1)} GB 有效缓存受保护` : '体检中'}
        />
        <Stat
          label="最近快照"
          value={String(snapshots.length)}
          unit="个"
          sub={latestText ? `最近一次 ${latestText}` : '暂无快照，首次执行前会自动生成'}
        />
      </div>

      {/* Needs attention */}
      <div className="mt-[22px]">
        <SectionTitle aside={report && anomalies.length > 0 ? `${anomalies.length} 项` : undefined}>需要注意</SectionTitle>
        <section className={`${panel} overflow-hidden`}>
          {!report ? (
            <div className="px-[18px] py-4 text-sm text-mute">体检完成后在这里列出需要处理的项目。</div>
          ) : anomalies.length === 0 ? (
            <div className="px-[18px] py-3.5">
              <Mark kind="ok">未检测到句柄泄漏、偷跑进程或封印目标复活</Mark>
            </div>
          ) : (
            anomalies.map((an, idx) => {
              const action = anomalyToAction(an);
              const checked = selectedActions.has(action.id);
              return (
                <label
                  key={an.id}
                  className={`flex items-center gap-3.5 px-[18px] py-3.5 cursor-pointer transition ${
                    idx > 0 ? 'border-t border-line' : ''
                  } ${checked ? 'bg-hover' : 'hover:bg-hover'}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleAction(action)}
                    aria-label={`选择：${action.title}`}
                    className={checkbox}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold">{an.title}</div>
                    <div className="mt-0.5 text-[13px] text-mute">{an.description}</div>
                    <div className="mt-0.5 text-[13px] text-mute">副作用：{an.sideEffect}</div>
                  </div>
                  <Mark kind={an.severity === 'high' ? 'warn' : 'info'}>{an.metricText}</Mark>
                </label>
              );
            })
          )}
        </section>
      </div>

      {/* Other checks: settings-style rows */}
      {rows.length > 0 && (
        <div className="mt-[22px]">
          <SectionTitle>其他检查</SectionTitle>
          <section className={`${panel} overflow-hidden`}>
            {rows.map((r, idx) => (
              <button
                key={r.page}
                onClick={() => onNavigate(r.page)}
                className={`w-full flex items-center px-[18px] py-[13px] text-left transition hover:bg-hover cursor-pointer ${
                  idx > 0 ? 'border-t border-line' : ''
                }`}
              >
                <span className="flex-1">{r.label}</span>
                <span className="text-[13px] text-mute mr-2.5 tabular-nums">{r.value}</span>
                <ChevronRight className="w-3.5 h-3.5 text-mute" aria-hidden="true" />
              </button>
            ))}
          </section>
        </div>
      )}
    </div>
  );
};
