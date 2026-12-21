import React from 'react';
import type { SystemScanReport } from '../../electron/engine/types';
import { btnGhost } from '../components/ui';

type NavTarget = 'overview' | 'services' | 'temp' | 'tuning' | 'rollback';

interface Props {
  report: SystemScanReport | null;
  scanning: boolean;
  dailyCleaning: boolean;
  score: number;
  queuedCount: number;
  onScan: () => void;
  onDailyClean: () => void;
  onNavigate: (page: NavTarget) => void;
  onOpenDiff: () => void;
}

const TICKS = 100;

export const OverviewPage: React.FC<Props> = ({
  report,
  scanning,
  dailyCleaning,
  score,
  queuedCount,
  onScan,
  onDailyClean,
  onNavigate,
  onOpenDiff
}) => {
  const hw = report?.hardware;
  const anomalies = report?.anomalies ?? [];
  const hasHigh = anomalies.some((a) => a.severity === 'high');
  const loud = anomalies.length >= 3 || hasHigh;
  const safeCleanMb = report
    ? report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((acc, c) => acc + c.sizeMb, 0)
    : 0;

  // One sentence verdict ---------------------------------------------------
  let word = '安静';
  let punct = 'text-lime';
  if (!report) {
    word = '检查中';
  } else if (loud) {
    word = '注意';
    punct = 'text-ember';
  }

  const names = anomalies.slice(0, 2).map((a) => a.processName);
  const first = anomalies[0];

  let headline: React.ReactNode;
  let detail: string;
  if (!report) {
    headline = '正在静默执行 3 秒只读体检…';
    detail = '采样进程 CPU 差分、内核句柄水位、封印防复活与分层缓存体积。';
  } else if (anomalies.length === 0) {
    headline = safeCleanMb < 50 ? '一切都在护栏内。' : `只有 ${safeCleanMb.toFixed(0)} MB 临时垃圾可清。`;
    detail = `没有句柄泄漏、偷跑进程或封印目标复活。${
      safeCleanMb < 50 ? '随时可以一键日清。' : '点下面的按钮就能清掉，不动开发与显卡缓存。'
    }`;
  } else {
    headline = (
      <>
        除了{anomalies.length === 1 ? '一件事' : `${anomalies.length} 件事`}：
        <span className="text-ember">
          {names.join('、')}
          {anomalies.length > names.length ? ' 等' : ''}
        </span>
        。
      </>
    );
    detail = first ? `${first.title}（${first.metricText}）。${first.sideEffect}` : '';
  }

  const lit = Math.round((score / 100) * TICKS);
  const planLine = hw ? `${hw.powerSchemeName}${hw.isBalancedPlan ? '已锁定' : ''} · ${score} / 100` : '读取中';

  return (
    <div className="min-h-full flex flex-col px-10 pt-1 pb-7">
      <div className="font-mono text-xs text-dim tracking-[0.15em] flex items-center gap-2.5">
        <span
          className={`w-2 h-2 rounded-full ${scanning ? 'bg-paper rg-blink' : loud ? 'bg-ember' : 'bg-lime'}`}
          aria-hidden="true"
        />
        {planLine}
      </div>

      <h1 className="mt-1 font-black leading-[0.98] tracking-[-0.03em] whitespace-nowrap text-[clamp(110px,20vw,272px)]">
        {word}
        <span className={punct}>。</span>
      </h1>

      <p className="mt-2 font-bold leading-[1.3] text-[clamp(20px,2.6vw,34px)]">{headline}</p>
      <p className="mt-2 text-[15px] text-dim max-w-[62ch] leading-relaxed line-clamp-2">{detail}</p>

      {report && anomalies.length > 0 && (
        <button
          onClick={() => onNavigate('services')}
          className="mt-3 self-start text-sm font-bold text-lime underline underline-offset-4 decoration-2 cursor-pointer"
        >
          查看并处理 →
        </button>
      )}

      <div className="mt-auto pt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button
          onClick={onDailyClean}
          disabled={dailyCleaning || scanning || !report}
          className="inline-flex items-center gap-4 h-[clamp(60px,7vw,84px)] px-[clamp(28px,3.4vw,44px)] rounded-full bg-lime text-ink font-black tracking-wide text-[clamp(20px,2.4vw,30px)] transition hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {dailyCleaning ? '日清中…' : '一键日清'}
          <span className="font-normal" aria-hidden="true">
            →
          </span>
        </button>
        <button
          onClick={onScan}
          disabled={scanning}
          className={`${btnGhost} !h-[clamp(60px,7vw,84px)] !px-[clamp(22px,2.4vw,30px)] !border-2 !border-paper !text-[clamp(15px,1.5vw,20px)] !font-bold`}
        >
          {scanning ? '扫描中…' : '深度复检'}
        </button>
        <div className="text-[13px] leading-[1.7] text-dim">
          {queuedCount > 0 ? (
            <>
              <span className="text-paper font-bold">已选 {queuedCount} 项</span> · 等待执行
              <br />
              <button onClick={onOpenDiff} className="text-lime underline underline-offset-4 cursor-pointer">
                预览 Diff 并执行 →
              </button>
            </>
          ) : (
            <>
              日清只清过期临时文件
              <br />
              其余变更先预览 Diff、再执行
            </>
          )}
        </div>
      </div>

      <div className="mt-7" role="img" aria-label={`健康分 ${score}，满分 100`}>
        <div className="flex h-7 gap-px">
          {Array.from({ length: TICKS }, (_, i) => (
            <span key={i} className="flex-1 flex justify-center">
              <i className={`block w-[2px] h-full ${i < lit ? (loud ? 'bg-ember' : 'bg-lime') : 'bg-[#3a3a36]'}`} />
            </span>
          ))}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[11.5px] text-dim">
          <span>0</span>
          <span className={loud ? 'text-ember' : 'text-lime'}>{score} 健康分</span>
          <span>100</span>
        </div>
      </div>
    </div>
  );
};
