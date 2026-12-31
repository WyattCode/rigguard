import React, { useEffect, useState } from 'react';
import { LoaderCircle, Search } from 'lucide-react';
import type { SpaceEntry, SpaceReport } from '../../electron/engine/types';
import { Row, Section, fmtMb } from './ui';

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

  const rows = (entries: SpaceEntry[]) => {
    const max = Math.max(1, ...entries.map((e) => e.sizeMb));
    return entries.map((e) => (
      <Row
        key={e.path}
        name={e.name}
        sub={e.path}
        bar={e.sizeMb / max}
        value={e.partial && e.sizeMb === 0 ? '大小未知' : `${e.partial ? '至少 ' : ''}${fmtMb(e.sizeMb)}`}
        control={
          <button className="btn" onClick={() => void window.iguard.showInFolder(e.path).catch(() => {})} aria-label={`打开 ${e.name} 的位置`}>
            打开位置
          </button>
        }
      />
    ));
  };

  return (
    <>
      <Section
        title="系统盘空间占用"
        note="仅查看，不删除文件"
        wide
        right={
          <button className="btn" onClick={run} disabled={busy}>
            {busy ? <LoaderCircle className="spin" /> : <Search />}
            {busy ? '正在分析…' : result ? '重新分析' : '开始分析'}
          </button>
        }
        after={
          <>
            {result?.partial && <p className="foot">部分位置超时或无法读取，标有“至少”的项目仅统计了可读内容。</p>}
            {error && <p className="foot warnt">分析失败：{error}</p>}
          </>
        }
      >
        {result ? rows(result.folders) : <Row name="分析占用空间较大的文件夹和文件" sub={busy ? '正在计算文件夹大小，约需 30 秒' : '约需 30 秒'} />}
      </Section>
      {result && (
        <Section title="超过 200 MB 的大文件" note={`${result.files.length} 个`} wide>
          {result.files.length > 0 ? rows(result.files) : <Row name="没有超过 200 MB 的文件" />}
        </Section>
      )}
    </>
  );
};
