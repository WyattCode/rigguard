import { useCallback, useEffect, useState } from 'react';

/** 'system' follows the OS light/dark setting (the default). */
export type ThemePref = 'system' | 'light' | 'dark';

const KEY = 'iguard.theme';
const LEGACY_KEY = 'rigguard.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function readThemePref(): ThemePref {
  try {
    const v = window.localStorage.getItem(KEY) ?? window.localStorage.getItem(LEGACY_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function resolveDark(pref: ThemePref): boolean {
  return pref === 'dark' || (pref === 'system' && window.matchMedia(DARK_QUERY).matches);
}

export function applyTheme(pref: ThemePref): void {
  document.documentElement.dataset.theme = resolveDark(pref) ? 'dark' : 'light';
}

export const THEME_ORDER: ThemePref[] = ['system', 'light', 'dark'];

export const THEME_LABEL: Record<ThemePref, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色'
};

export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(readThemePref);

  // Apply now, and keep following the OS while the preference is "system".
  useEffect(() => {
    applyTheme(pref);
    if (pref !== 'system') return;
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  const setPref = useCallback((next: ThemePref) => {
    try {
      if (next === 'system') {
        window.localStorage.removeItem(KEY);
        window.localStorage.removeItem(LEGACY_KEY);
      } else window.localStorage.setItem(KEY, next);
    } catch {
      // storage unavailable: the choice still applies for this session
    }
    setPrefState(next);
  }, []);

  const cycle = useCallback(() => {
    setPref(THEME_ORDER[(THEME_ORDER.indexOf(pref) + 1) % THEME_ORDER.length]);
  }, [pref, setPref]);

  return { pref, setPref, cycle };
}
