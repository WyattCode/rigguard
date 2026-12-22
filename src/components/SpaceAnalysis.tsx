import React, { useEffect, useState } from 'react';
import type { SpaceEntry, SpaceReport } from '../../electron/engine/types';
import { SectionTitle, btnGhost, btnSmall, panel } from './ui';
import { fmtMb } from './ProcessRanking';

/** Kept outside the component so switching pages does not throw away a slow measurement. */
let cached: SpaceReport | null = null;
let pending: Promise<SpaceReport> | null = null;

export const SpaceAnalysis: React.FC = () => {
  const [result, setResult] = useState<SpaceReport | null>(cached);
  const [busy, setBusy] = useState(pending !== null);
  const [error, setError] = useState('');

  const run = async () => {
    setBusy(true);
    setError('');
    pending ??= window.iguard.analyzeSpace().finally(() => {
      pending = null;
    });
    try {
      cached = await pending;
      setResult(cached);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Coming back while a measurement is still running picks it up again.
  useEffect(() => {
    if (pending) void run();
  }, []);

  const list = (entries: SpaceEntry[]) => (
    <div className={`${panel} overflow-hidden`}>
      {entries.map((e, idx) => (
        <div key={e.path} className={`px-[18px] py-2.5 flex items-center gap-4 ${idx > 0 ? 'border-t border-line' : ''}`}>
          <div className="flex-1 min-w-0">
            <div className="truncate font-semibold">{e.name}</div>
            <div className="truncate text-xs text-mute" title={e.path}>{e.path}</div>
          </div>
          <div className="tabular-nums">
            {e.partial && <span className="text-xs text-mute">至少 </span>}
            {fmtMb(e.sizeMb)}
          </div>
          <button onClick={() => window.iguard.showInFolder(e.path)} className={btnSmall}>
            打开位置
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <section>
      <SectionTitle aside="只查看，不删除">C 盘空间去哪了</SectionTitle>
      <div className="flex items-center gap-3 pb-3">
        <button onClick={run} disabled={busy} className={btnGhost}>
          {busy ? '正在统计…（约半分钟）' : result ? '重新统计' : '开始分析'}
        </button>
        {result?.partial && <span className="text-[13px] text-mute">文件太多，标“至少”的文件夹只统计了一部分。</span>}
        {error && <span className="text-[13px] text-warn">分析失败：{error}</span>}
      </div>
      {result && (
        <div className="space-y-4">
          {list(result.folders)}
          {result.files.length > 0 && (
            <div>
              <SectionTitle aside={`${result.files.length} 个`}>超过 200 MB 的大文件</SectionTitle>
              {list(result.files)}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
