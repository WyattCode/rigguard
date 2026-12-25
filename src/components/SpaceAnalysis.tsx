import React, { useEffect, useState } from 'react';
import { HardDrive, LoaderCircle, Search } from 'lucide-react';
import type { SpaceEntry, SpaceReport } from '../../electron/engine/types';
import { Bar, fmtMb } from './ui';

/** Kept outside the component so switching pages does not throw away a slow measurement. */
let cached: SpaceReport | null = null;
let pending: Promise<SpaceReport> | null = null;

export const SpaceAnalysis: React.FC = () => {
  const [result, setResult] = useState<SpaceReport | null>(cached);
  const [busy, setBusy] = useState(pending !== null);
  const [error, setError] = useState('');
  const [drive, setDrive] = useState('');

  useEffect(() => {
    window.iguard
      .quickFacts()
      .then((f) => f.cTotalGb > 0 && setDrive(`剩余 ${Math.round(f.cFreeGb)} GB，一共 ${Math.round(f.cTotalGb)} GB。`))
      .catch(() => {});
  }, []);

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

  const list = (entries: SpaceEntry[]) => {
    const max = Math.max(1, ...entries.map((e) => e.sizeMb));
    return (
      <ul className="list">
        {entries.map((e) => (
          <li key={e.path}>
            <div className="grow">
              <div className="row between">
                <h3 className="truncate">{e.name}</h3>
                <b className="num">
                  {e.partial ? '至少 ' : ''}
                  {fmtMb(e.sizeMb)}
                </b>
              </div>
              <div className="my-1">
                <Bar value={e.sizeMb} max={max} />
              </div>
              <p className="sm mut truncate" title={e.path}>
                {e.path}
              </p>
            </div>
            <button className="btn" onClick={() => window.iguard.showInFolder(e.path)} aria-label={`打开 ${e.name} 的位置`}>
              打开位置
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <section className="tile">
      <div className="row wrap">
        <HardDrive />
        <div className="grow min-w-[220px]">
          <h2>C 盘空间占用</h2>
          <p className="sm mut">
            {drive}
            {busy ? '正在计算各个文件夹的大小，大约半分钟。' : '只查看，不删除。'}
          </p>
        </div>
        <button className="btn" onClick={run} disabled={busy}>
          {busy ? <LoaderCircle className="spin" /> : <Search />}
          {busy ? '正在统计…' : result ? '重新统计' : '开始分析'}
        </button>
      </div>
      {result?.partial && <p className="sm mut">文件太多，标“至少”的文件夹只统计了一部分。</p>}
      {error && <p className="sm warnt">分析失败：{error}</p>}
      {result && (
        <div className="tg halves">
          <div>
            <h3>按位置</h3>
            {list(result.folders)}
          </div>
          <div>
            <h3>超过 200 MB 的大文件（{result.files.length}）</h3>
            {result.files.length > 0 ? list(result.files) : <p className="sm mut">没有这么大的文件。</p>}
          </div>
        </div>
      )}
    </section>
  );
};
