import React from 'react';
import { CheckCircle2, AlertTriangle, Loader2, ChevronRight } from 'lucide-react';
import type { ActionItem, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { anomalyToAction } from '../lib/actions';
import { PAGE_LABEL } from '../lib/labels';
import { PageHead, SectionTitle, Mark, btnGhost, btnPrimary, checkbox, panel } from '../components/ui';

type NavTarget = 'overview' | 'services' | 'startup' | 'temp' | 'tuning' | 'rollback';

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
  onResetHistory: () => void;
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
  onNavigate,
  onResetHistory
}) => {
  const hw = report?.hardware;
  const anomalies = report?.anomalies ?? [];
  const alerts = report?.alerts ?? [];
  const issueCount = anomalies.length + alerts.length;
  const loud = issueCount >= 3 || anomalies.some((a) => a.severity === 'high') || alerts.some((a) => a.severity === 'high');
  const busy = scanning || !report;

  const safeCaches = report ? report.caches.filter((c) => c.tier === 'safe') : [];
  const protectedCaches = report ? report.caches.filter((c) => c.tier === 'protected') : [];
  const safeCleanMb = safeCaches.filter((c) => !c.requiresAdmin).reduce((a, c) => a + c.sizeMb, 0);
  const protectedGb = protectedCaches.reduce((a, c) => a + c.sizeMb, 0) / 1024;
  const blocked = report ? report.sealedTargets.filter((t) => t.blocked) : [];
  const cleanSealed = blocked.filter((t) => t.isClean).length;
  const totalSealed = blocked.length;
  // Same rule as the list on the background page, so the two counts agree.
  const startsItself = report ? report.apps.length + report.sealedTargets.filter((t) => !t.blocked && !t.isClean).length : 0;
  const history = report?.history ?? [];
  const first = history[0];
  const last = history[history.length - 1];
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
  } else if (issueCount > 0) {
    tone = 'warn';
    headline = `有 ${issueCount} 项需要${loud ? '处理' : '注意'}`;
  }

  const detailParts: string[] = [];
  if (!busy) {
    if (issueCount === 0) detailParts.push('没有需要注意的项');
    if (hw) detailParts.push(`电源计划：${hw.powerSchemeName}${hw.isBalancedPlan ? '（已锁定）' : ''}`);
    detailParts.push(`上次体检 ${new Date(report!.timestamp).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5)}（${(report!.scanDurationMs / 1000).toFixed(1)} 秒）`);
  } else {
    detailParts.push('正在只读检查后台程序、资源占用和缓存大小，不会改动任何东西');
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
        {
          page: 'services',
          label: PAGE_LABEL.services,
          value:
            totalSealed === 0
              ? `${startsItself} 个程序会自己在后台启动`
              : cleanSealed === totalSealed
                ? `${totalSealed} 个已拦住，没有再运行`
                : `${totalSealed - cleanSealed} 个又在后台运行`
        },
        { page: 'startup', label: PAGE_LABEL.startup, value: report.startupRead ? `${report.startup.filter((i) => i.enabled).length} 项开机自动启动` : '这次没有读到' },
        {
          page: 'tuning',
          label: PAGE_LABEL.tuning,
          value: `${optimized} / ${totalTunings} 项已优化${firstPending ? ` · ${firstPending.name} 还没优化` : ''}`
        },
        { page: 'temp', label: PAGE_LABEL.temp, value: `${safeCaches.length} 项可放心清理 · ${protectedCaches.length} 项建议保留` }
      ]
    : [];

  return (
    <div className="pb-2">
      <PageHead title={PAGE_LABEL.overview} />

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
            {dailyCleaning ? '清理中…' : '一键清理'}
          </button>
        </div>
      </section>

      {/* Summary cards */}
      <div className="mt-3 grid grid-cols-3 gap-3">
        <Stat
          label="健康分"
          value={String(score)}
          unit="/ 100"
          sub={loud || score < 75 ? '建议先处理下方的项目' : score < 100 ? '有少量可优化项' : '各项指标都正常'}
        >
          <div className="mt-2.5 h-1 rounded-sm bg-track" role="img" aria-label={`健康分 ${score}，满分 100`}>
            <div className={`h-full rounded-sm ${loud ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${score}%` }} />
          </div>
        </Stat>
        <Stat
          label="可放心清理"
          value={report ? safeCleanMb.toFixed(1) : '--'}
          unit="MB"
          sub={report ? `另有 ${protectedGb.toFixed(1)} GB 缓存建议保留（清了会变慢）` : '体检中'}
        />
        <Stat
          label="最近备份"
          value={String(snapshots.length)}
          unit="个"
          sub={latestText ? `最近一次 ${latestText}` : '还没有备份，第一次修改前会自动备份'}
        />
      </div>

      {/* Needs attention: only when there is something to act on (the banner already says "all clear") */}
      {report && issueCount > 0 && (
        <div className="mt-[22px]">
          <SectionTitle aside={`${issueCount} 项`}>需要注意</SectionTitle>
          <section className={`${panel} overflow-hidden`}>
            {alerts.map((al, idx) => (
              <div key={al.id} className={`px-[18px] py-3.5 ${idx > 0 ? 'border-t border-line' : ''}`}>
                <Mark kind="warn">{al.title}</Mark>
                <div className="mt-0.5 text-[13px] text-mute">{al.description}</div>
              </div>
            ))}
            {anomalies.map((an, idx) => {
              const action = anomalyToAction(an);
              const checked = selectedActions.has(action.id);
              return (
                <label
                  key={an.id}
                  className={`flex items-center gap-3.5 px-[18px] py-3.5 cursor-pointer transition ${
                    idx > 0 || alerts.length > 0 ? 'border-t border-line' : ''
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
            })}
          </section>
        </div>
      )}

      {/* Before / after */}
      {first && last && (
        <div className="mt-[22px]">
          <SectionTitle aside={history.length > 1 ? `从 ${new Date(first.t).toLocaleDateString('zh-CN')} 起` : '刚开始记录'}>前后对比</SectionTitle>
          <section className={`${panel} px-[18px] py-3.5`}>
            <div className="grid grid-cols-4 gap-3">
              {([
                ['开机启动项', first.startupOn, last.startupOn, '项'],
                ['运行中的进程', first.processCount, last.processCount, '个'],
                ['空闲内存', first.freeRamGb, last.freeRamGb, 'GB'],
                ['C 盘剩余', first.cFreeGb, last.cFreeGb, 'GB']
              ] as const).map(([label, before, now, unit]) => (
                <div key={label}>
                  <div className="text-xs text-mute">{label}</div>
                  <div className="mt-1 tabular-nums">
                    <span className="text-mute">{before} → </span>
                    <span className="text-lg font-semibold">{now}</span>
                    <span className="text-xs text-mute"> {unit}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-3 text-xs text-mute">
              <span>左边是第一次记录，右边是现在。内存和进程数会随你正在用的软件波动。</span>
              <button onClick={onResetHistory} className="shrink-0 hover:text-fg underline cursor-pointer">从现在重新记录</button>
            </div>
          </section>
        </div>
      )}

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
