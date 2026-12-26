import React from 'react';
import type { Slice } from '../lib/memory';
import { fmtMb } from './ui';

const LOOK: Record<Slice['kind'], string> = { other: '', prog: ' prog', save: ' save', cut: ' cut2', free: ' free' };

/** The bar in the header. Every part carries its own name and size, so it needs no legend. */
export const Strip: React.FC<{ title: string; note: string; /** The note is something to act on. */ warn?: boolean; /** One thin line, on pages that have nothing to do with it. */ slim?: boolean; slices: Slice[] }> = ({ title, note, warn, slim, slices }) => {
  const total = slices.reduce((a, s) => a + s.mb, 0) || 1;
  const text = (s: Slice) => (s.bare ? s.name : `${s.name} ${fmtMb(s.mb)}`);
  return (
    <div className={`strip${slim ? ' slim' : ''}`}>
      <header>
        <b>{title}</b>
        <span className={warn ? 'low' : undefined}>{note}</span>
      </header>
      {/* Not part of the drag area, or the full names could not be shown on hover. */}
      <div className="mem app-no-drag" role="img" aria-label={`${title}：${slices.map(text).join('，')}`}>
        {slices.map((s) => (
          <div key={s.key} className={`sg${LOOK[s.kind]}`} style={{ flexGrow: Math.max(0.001, s.mb / total) }} title={text(s)}>
            {!slim && <b className="cut">{s.name}</b>}
            {!slim && !s.bare && <span className="num">{fmtMb(s.mb)}</span>}
          </div>
        ))}
      </div>
    </div>
  );
};
