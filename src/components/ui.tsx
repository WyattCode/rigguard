import React from 'react';

/** Shared class strings and tiny building blocks for the "H" poster design language. */

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-lime text-ink text-sm font-black tracking-wide transition hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';

export const btnGhost =
  'inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full border border-paper/35 text-paper text-sm font-bold transition hover:border-paper disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';

export const btnSmall =
  'inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full border border-paper/30 text-paper text-xs font-bold transition hover:border-paper disabled:opacity-50 cursor-pointer';

export const checkbox = 'w-5 h-5 shrink-0 accent-[#c8ff3a] cursor-pointer disabled:cursor-not-allowed disabled:opacity-30';

interface PageHeadProps {
  index: string;
  kicker: string;
  title: string;
  desc?: React.ReactNode;
  right?: React.ReactNode;
}

export const PageHead: React.FC<PageHeadProps> = ({ index, kicker, title, desc, right }) => (
  <div className="flex flex-wrap items-end justify-between gap-4 pb-6">
    <div className="min-w-0">
      <div className="font-mono text-xs text-dim tracking-[0.15em]">
        {index} / {kicker}
      </div>
      <h1 className="mt-1 font-black leading-[1.05] tracking-[-0.02em] text-[clamp(30px,4.2vw,52px)]">{title}</h1>
      {desc && <p className="mt-2 text-sm text-dim max-w-[62ch] leading-relaxed">{desc}</p>}
    </div>
    {right}
  </div>
);

export const SectionTitle: React.FC<{ children: React.ReactNode; tone?: 'dim' | 'lime' | 'ember'; aside?: React.ReactNode }> = ({
  children,
  tone = 'dim',
  aside
}) => (
  <div className="flex items-center justify-between gap-3 pb-2">
    <h2
      className={`font-mono text-xs tracking-[0.12em] ${
        tone === 'lime' ? 'text-lime' : tone === 'ember' ? 'text-ember' : 'text-dim'
      }`}
    >
      {children}
    </h2>
    {aside && <span className="font-mono text-xs text-dim">{aside}</span>}
  </div>
);

/** Status text that never relies on colour alone: glyph + words. */
export const Mark: React.FC<{ kind: 'ok' | 'warn' | 'info' | 'dim'; children: React.ReactNode }> = ({ kind, children }) => {
  const glyph = kind === 'ok' ? '✓' : kind === 'warn' ? '▲' : kind === 'info' ? '●' : '○';
  const tone = kind === 'ok' ? 'text-lime' : kind === 'warn' ? 'text-ember' : kind === 'info' ? 'text-paper' : 'text-dim';
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-bold whitespace-nowrap ${tone}`}>
      <span aria-hidden="true">{glyph}</span>
      {children}
    </span>
  );
};
