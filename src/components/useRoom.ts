import { useLayoutEffect, useRef, useState } from 'react';

/** Longer lists than this belong on their own page. */
export const MOST = 12;

/** Details the person opened may well need scrolling; rows that come and go meanwhile would not help. */
const reading = () => document.querySelector('main .r [aria-expanded="true"]') !== null;

/**
 * As many rows as fit, so a page opens without a scroll bar whatever the window, the zoom and the text above.
 * The first `first` rows are the startup programs; the list below them gives way before any of those does.
 * Measured again when `content` changes: what else is on the page may have become shorter.
 */
export function useRoom(first = 0, content: string | number = ''): number {
  const most = first + MOST;
  // A new object each time, so that starting over is measured again even when the number is the same.
  const [room, setRoom] = useState({ rows: most });
  const known = useRef(content);
  useLayoutEffect(() => {
    if (known.current === content) return;
    known.current = content;
    setRoom({ rows: most });
  }, [content, most]);
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>('main');
    const over = view ? view.scrollHeight - view.clientHeight : 0;
    if (reading()) return;
    if (over > 0 && room.rows > 0) setRoom({ rows: Math.max(room.rows > first ? first : 0, room.rows - Math.ceil(over / 44)) });
  });
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>('main');
    if (!view) return;
    let size = '';
    const watch = new ResizeObserver(() => {
      const now = `${view.offsetWidth}x${view.offsetHeight}`;
      if (size && now !== size && !reading()) setRoom({ rows: most });
      size = now;
    });
    watch.observe(view);
    return () => watch.disconnect();
  }, [most]);
  return room.rows;
}
