import type { LiveSample, ProcessRow } from '../../electron/engine/types';

export type Metric = 'memMb' | 'cpuPct' | 'ioMbps';

const top = (rows: ProcessRow[], by: Metric) => [...rows].sort((a, b) => b[by] - a[by])[0];
const gb = (mb: number) => (mb >= 999.5 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/**
 * One sentence on what is slowing the computer at this moment, and which ranking shows it.
 * When none of the three is high it says so: the cause is then not something a program is using.
 */
export function liveVerdict(s: LiveSample): { text: string; by: Metric | null } {
  const cpu = top(s.processes, 'cpuPct');
  const mem = top(s.processes, 'memMb');
  const io = top(s.processes, 'ioMbps');
  if (s.cpuPct >= 80 && cpu) return { text: `处理器占用 ${s.cpuPct}%，其中 ${cpu.label} 占用 ${cpu.cpuPct}%`, by: 'cpuPct' };
  if (s.memPct >= 85 && mem) return { text: `内存占用 ${s.memPct}%，其中 ${mem.label} 占用 ${gb(mem.memMb)}`, by: 'memMb' };
  if (io && io.ioMbps >= 30) return { text: `${io.label} 正在大量读写磁盘，速度 ${Math.round(io.ioMbps)} MB/s`, by: 'ioMbps' };
  return { text: `处理器占用 ${s.cpuPct}%，内存占用 ${s.memPct}%，未发现占用过高`, by: null };
}
