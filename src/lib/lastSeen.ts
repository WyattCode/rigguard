/**
 * What the last check found starting at sign-in, so the home page has something real to show
 * before the next one. Opening the app still does not check anything.
 */
export interface SeenProgram {
  key: string;
  name: string;
  mb: number;
  /** Missing in records written before 1.15. */
  about?: string;
}

export interface LastSeen {
  at: string;
  programs: SeenProgram[];
  /** What that check concluded; missing in records written before 1.13. */
  headline?: string;
  /** Process names behind what it suggested; missing in records written before 1.17. */
  suggested?: string[];
}

const KEY = 'iguard.lastSeen';

/** Saved by an earlier version, in words that are no longer used. */
const HEADLINES: [RegExp, string][] = [
  [/^(没有别的需要处理的|除了你保留的，没有要处理的|没有要处理的|没有要处理的程序)$/, '没有需要处理的程序'],
  [/^没有发现拖慢电脑的东西$/, '未发现影响性能的程序'],
  [/^硬盘出问题了，先备份重要文件$/, '硬盘状态异常，请先备份重要文件'],
  [/^内存快用满了$/, '可用内存不足'],
  [/^有 (\d+) 个程序不必一直开着$/, '发现 $1 个可优化的程序'],
  [/^有 (\d+) 个程序不必开机就?启动$/, '$1 个程序可关闭开机启动'],
  [/^有 (\d+) 个程序一直在后台运行$/, '$1 个程序持续在后台运行'],
  [/^有 (\d+) 个程序在后台运行$/, '$1 个程序正在后台运行'],
  [/^有 (\d+) 个开机启动项$/, '$1 个程序开机启动'],
  [/^有 (\d+) 个程序占用偏高$/, '$1 个程序占用过高'],
  [/ 占用偏高$/, ' 占用过高']
];
const ABOUT: [RegExp, string][] = [
  [/不自动(启动|运行)时/g, '关闭自启后'],
  [/不(在开机时)?运行时?/g, '禁用后']
];
const inTodaysWords = (text: string, words: [RegExp, string][]) => words.reduce((t, [was, is]) => t.replace(was, is), text);

const isSeenProgram = (value: unknown): value is SeenProgram => {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<SeenProgram>;
  return (
    typeof p.key === 'string' &&
    typeof p.name === 'string' &&
    typeof p.mb === 'number' &&
    Number.isFinite(p.mb) &&
    (p.about === undefined || typeof p.about === 'string')
  );
};

export function readLastSeen(): LastSeen | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const v = parsed as Partial<LastSeen>;
    if (typeof v.at !== 'string' || Number.isNaN(Date.parse(v.at))) return null;
    if (!Array.isArray(v.programs) || !v.programs.every(isSeenProgram)) return null;
    const headline = typeof v.headline === 'string' ? inTodaysWords(v.headline, HEADLINES) : undefined;
    const programs = v.programs.map((p) => ({ ...p, ...(p.about ? { about: inTodaysWords(p.about, ABOUT) } : {}) }));
    const suggested = Array.isArray(v.suggested) ? v.suggested.filter((s): s is string => typeof s === 'string') : undefined;
    return { at: v.at, programs, ...(headline ? { headline } : {}), ...(suggested ? { suggested } : {}) };
  } catch {
    return null;
  }
}

export function saveLastSeen(programs: SeenProgram[], headline: string, suggested: string[]): LastSeen {
  const seen = { headline, suggested, at: new Date().toISOString(), programs: programs.map(({ key, name, mb, about }) => ({ key, name, mb, about })) };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // Storage unavailable: it is still shown for this session.
  }
  return seen;
}
