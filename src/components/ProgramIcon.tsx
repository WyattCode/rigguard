import React, { useEffect, useState } from 'react';

/** Icons Windows already has for each program; a letter stands in until one arrives or if none exists. */
const cache = new Map<string, string>();

export function useProgramIcons(paths: string[]): Map<string, string> {
  const [, bump] = useState(0);
  const key = paths.join('|');
  useEffect(() => {
    const missing = key.split('|').filter((p) => p && !cache.has(p));
    if (missing.length === 0) return;
    let live = true;
    window.iguard
      .programIcons(missing)
      .then((found) => {
        for (const p of missing) cache.set(p, found[p] ?? '');
        if (live) bump((n) => n + 1);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  return cache;
}

export const ProgramIcon: React.FC<{ name: string; path?: string; size?: number }> = ({ name, path, size = 24 }) => {
  const src = path ? cache.get(path) : '';
  return src ? (
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-[5px]" draggable={false} />
  ) : (
    <span
      aria-hidden="true"
      className="shrink-0 rounded-[6px] bg-sel flex items-center justify-center font-semibold"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
};
