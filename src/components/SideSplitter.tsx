import React, { useLayoutEffect, useRef, useState } from 'react';

// index.css clamps to the same minimum, and lower than MAX when the window is narrow.
const MIN = 156;
const MAX = 280;
const KEY = 'iguard.sideWidth';

const clamp = (px: number) => Math.round(Math.min(MAX, Math.max(MIN, px)));

/** null: never dragged, so the stylesheet picks the width for the window size. */
function saved(): number | null {
  try {
    const v = Number(window.localStorage.getItem(KEY));
    return v ? clamp(v) : null;
  } catch {
    return null;
  }
}

/** The draggable edge of the menu. Double click puts the default width back. */
export function SideSplitter() {
  const [width, setWidth] = useState(saved);
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const grip = useRef(0);

  useLayoutEffect(() => {
    const root = document.documentElement.style;
    if (width === null) root.removeProperty('--side');
    else root.setProperty('--side', `${width}px`);
    try {
      if (width === null) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, String(width));
    } catch {
      // Storage unavailable: the width still applies until the app closes.
    }
  }, [width]);

  // The handle sits on the edge, so its middle is the width shown right now.
  const shown = () => {
    const box = ref.current!.getBoundingClientRect();
    return box.left + box.width / 2;
  };

  return (
    <div
      ref={ref}
      className={`splitter app-no-drag ${dragging ? 'on' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="菜单宽度"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={width ?? 180}
      tabIndex={0}
      title="拖动调整菜单宽度，双击恢复默认"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        grip.current = e.clientX - shown();
        setDragging(true);
      }}
      onPointerMove={(e) => dragging && setWidth(clamp(e.clientX - grip.current))}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? -8 : e.key === 'ArrowRight' ? 8 : 0;
        if (!step) return;
        e.preventDefault();
        setWidth(clamp(shown() + step));
      }}
    />
  );
}
