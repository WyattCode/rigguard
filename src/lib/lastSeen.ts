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

export function readLastSeen(): LastSeen | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as LastSeen | null;
    // Saved by 1.15.0 and earlier, where the headline leaned on a line that is not shown with it.
    if (v && ['没有别的需要处理的', '除了你保留的，没有要处理的'].includes(v.headline ?? '')) v.headline = '没有要处理的';
    return v && Array.isArray(v.programs) ? v : null;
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
