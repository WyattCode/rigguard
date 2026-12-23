import React from 'react';

/** Shared class strings and small building blocks for the Windows 11 style UI (light + dark). */

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 h-9 px-5 rounded-[5px] bg-accent text-onaccent text-sm font-semibold transition hover:brightness-110 disabled:bg-sel disabled:text-mute disabled:hover:brightness-100 disabled:cursor-not-allowed cursor-pointer';

export const btnGhost =
  'inline-flex items-center justify-center gap-2 h-9 px-4 rounded-[5px] border border-line2 bg-card text-fg text-sm transition hover:bg-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

export const btnSmall =
  'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[5px] border border-line2 bg-card text-fg text-[13px] transition hover:bg-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

export const checkbox =
  'w-[18px] h-[18px] shrink-0 accent-accent cursor-pointer disabled:cursor-not-allowed disabled:opacity-40';

/** White (or dark-grey) panel with the thin Fluent border. */
export const panel = 'bg-card border border-line rounded-[10px] shadow-card';

interface PageHeadProps {
  title: string;
  desc?: React.ReactNode;
  right?: React.ReactNode;
  /** Tighter bottom spacing when sections follow directly. */
  compact?: boolean;
}

export const PageHead: React.FC<PageHeadProps> = ({ title, desc, right, compact }) => (
  <div className={`flex flex-wrap items-end justify-between gap-4 pt-1.5 ${compact ? 'pb-2' : 'pb-5'}`}>
    <div className="min-w-0">
      <h1 className="font-display text-[28px] leading-[1.2] font-bold">{title}</h1>
      {desc && <p className="mt-1.5 text-[13px] text-mute max-w-[70ch] leading-relaxed">{desc}</p>}
    </div>
    {right}
  </div>
);

export const SectionTitle: React.FC<{ children: React.ReactNode; aside?: React.ReactNode }> = ({ children, aside }) => (
  <div className="flex items-baseline justify-between gap-3 pb-2">
    <h2 className="text-sm font-semibold">{children}</h2>
    {aside && <span className="text-xs text-mute tabular-nums">{aside}</span>}
  </div>
);

/** Status text that never relies on colour alone: glyph + words. */
export const Mark: React.FC<{ kind: 'ok' | 'warn' | 'info' | 'dim'; children: React.ReactNode }> = ({ kind, children }) => {
  const glyph = kind === 'ok' ? '✓' : kind === 'warn' ? '▲' : kind === 'info' ? '●' : '○';
  const tone = kind === 'ok' ? 'text-ok' : kind === 'warn' ? 'text-warn' : kind === 'info' ? 'text-fg' : 'text-mute';
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap tabular-nums ${tone}`}>
      <span aria-hidden="true">{glyph}</span>
      {children}
    </span>
  );
};

/** Win11-style switch with an on/off word beside it (state is not colour-only). */
export const Switch: React.FC<{
  on: boolean;
  label: string;
  /** Words shown beside the switch; must describe the state, not just on/off. */
  text: string;
  title?: string;
  onClick: () => void;
}> = ({ on, label, text, title, onClick }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={`${label}：${text}`}
    title={title}
    onClick={onClick}
    className="shrink-0 inline-flex items-center gap-2.5 cursor-pointer"
  >
    <span className="min-w-[3.25rem] text-right text-[13px] text-mute" aria-hidden="true">
      {text}
    </span>
    <span
      className={`w-10 h-5 rounded-full flex items-center px-[3px] transition ${
        on ? 'bg-accent justify-end' : 'border border-mute justify-start'
      }`}
    >
      <span className={`w-3.5 h-3.5 rounded-full ${on ? 'bg-onaccent' : 'bg-mute'}`} />
    </span>
  </button>
);
