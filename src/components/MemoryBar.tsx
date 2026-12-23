import React from 'react';

/** The one picture that carries the home page: the machine's memory, drawn to scale. */
export type SegmentKind = 'used' | 'boot' | 'back' | 'later' | 'free';

export interface Segment {
  kind: SegmentKind;
  mb: number;
  label: string;
  value?: string;
  strong?: boolean;
}

export const fmtGb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

export const MemoryBar: React.FC<{ segments: Segment[]; total: number; height?: number }> = ({ segments, total, height = 36 }) => (
  <div
    role="img"
    aria-label={`内存共 ${fmtGb(total)}：${segments.map((s) => `${s.label} ${s.value ?? fmtGb(s.mb)}`).join('，')}`}
    className="flex gap-0.5 rounded-md overflow-hidden"
    style={{ height }}
  >
    {segments
      .filter((s) => s.mb > 0)
      .map((s) => (
        <div key={s.kind} className={`mem-${s.kind} transition-[width] duration-500`} style={{ width: `${(s.mb / Math.max(total, 1)) * 100}%` }} />
      ))}
  </div>
);

export const Legend: React.FC<{ segments: Segment[] }> = ({ segments }) => (
  <div className="flex flex-wrap gap-x-7 gap-y-1 mt-3 text-[13px]">
    {segments
      // Parts too small to show would only add noise to the key.
      .filter((s) => s.kind === 'free' || s.mb >= 50)
      .map((s) => (
        <span key={s.kind} className="flex items-center gap-2">
          <span aria-hidden="true" className={`w-3 h-3 rounded-[3px] mem-${s.kind}`} />
          <span className="text-mute">{s.label}</span>
          <b className={s.strong ? 'font-bold' : 'font-semibold'}>{s.value ?? fmtGb(s.mb)}</b>
        </span>
      ))}
  </div>
);
