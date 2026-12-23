/**
 * What the last check found starting at sign-in, so the home page has something real to show
 * before the next one. Opening the app still does not check anything.
 */
export interface SeenProgram {
  key: string;
  name: string;
  mb: number;
}

export interface LastSeen {
  at: string;
  programs: SeenProgram[];
}

const KEY = 'iguard.lastSeen';

export function readLastSeen(): LastSeen | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as LastSeen | null;
    return v && Array.isArray(v.programs) ? v : null;
  } catch {
    return null;
  }
}

export function saveLastSeen(programs: SeenProgram[]): LastSeen {
  const seen = { at: new Date().toISOString(), programs: programs.map(({ key, name, mb }) => ({ key, name, mb })) };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // Storage unavailable: it is still shown for this session.
  }
  return seen;
}
