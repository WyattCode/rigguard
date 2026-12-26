import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, CircleCheck, CircleDashed, LoaderCircle, Minus } from 'lucide-react';

/** Building blocks shared by every page. Their looks live in src/index.css. */

export const fmtMb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v || 0));

/** A tick box that can also be half ticked. */
export const Tick: React.FC<{ state: boolean | 'mixed'; label: string; onClick: () => void; disabled?: boolean }> = ({ state, label, onClick, disabled }) => (
  <button type="button" className="tick" role="checkbox" aria-checked={state} aria-label={label} onClick={onClick} disabled={disabled}>
    {state === true ? <Check aria-hidden="true" /> : state === 'mixed' ? <Minus aria-hidden="true" /> : null}
  </button>
);

export const Switch: React.FC<{ on: boolean; label: string; onClick: () => void; disabled?: boolean; title?: string }> = ({ on, label, onClick, disabled, title }) => (
  <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} title={title} onClick={onClick} disabled={disabled} />
);

/** A button that puts something on the to-do list; nothing happens until the list is confirmed. */
export const QueueButton: React.FC<{ queued: boolean; idle: string; undo: string; label: string; onClick: () => void; disabled?: boolean; big?: boolean; main?: boolean; icon?: React.ReactNode }> = (p) => (
  <button type="button" className={`btn${p.big ? ' big' : ''}${p.main && !p.queued ? ' pri' : ''}`} aria-pressed={p.queued} aria-label={p.label} onClick={p.onClick} disabled={p.disabled}>
    {!p.queued && p.icon}
    {p.queued ? p.undo : p.idle}
  </button>
);

/** Where one step of something under way stands. */
export const StateIcon: React.FC<{ state: 'done' | 'doing' | 'todo' | 'nothing' }> = ({ state }) => (
  <span className={`ico ${state}`} aria-hidden="true">
    {state === 'done' ? <CircleCheck /> : state === 'doing' ? <LoaderCircle className="spin" /> : state === 'nothing' ? <Minus /> : <CircleDashed />}
  </span>
);

interface RowProps {
  name: React.ReactNode;
  /** Read out for the details button, and shown when the name is cut short. */
  label?: string;
  tick?: React.ReactNode;
  /** Unticked rows step back a little. */
  off?: boolean;
  icon?: React.ReactNode;
  sub?: React.ReactNode;
  warn?: boolean;
  /** 0 to 1. */
  bar?: number;
  value?: React.ReactNode;
  control?: React.ReactNode;
  /** The first row of a second column: no line above it. */
  top?: boolean;
  /** Long names wrap instead of being cut. */
  wrap?: boolean;
  /** Details, opened with the arrow at the end of the row. */
  children?: React.ReactNode;
}

/** One line of a list: the same columns on every page. */
export const Row: React.FC<RowProps> = (p) => {
  const [open, setOpen] = useState(false);
  const more = Boolean(p.children);
  const flip = () => setOpen((v) => !v);
  const label = p.label ?? (typeof p.name === 'string' ? p.name : undefined);
  return (
    <li className={`r${p.off ? ' off' : ''}${p.top ? ' turn' : ''}`}>
      {p.tick}
      {p.icon}
      <div className={`t${more ? ' link' : ''}`} onClick={more ? flip : undefined}>
        <b className={p.wrap ? undefined : 'cut'} title={label}>
          {p.name}
        </b>
        {p.sub && <p className={p.warn ? 'warnt' : undefined}>{p.sub}</p>}
      </div>
      {p.bar !== undefined && (
        <span className="bar" aria-hidden="true">
          <i style={{ width: p.bar > 0 ? `${Math.max(3, clamp01(p.bar) * 100)}%` : 0 }} />
        </span>
      )}
      {p.value !== undefined && <span className="v num">{p.value}</span>}
      {p.control && <div className="c">{p.control}</div>}
      {more && (
        <button type="button" className="mo" aria-expanded={open} aria-label={`${label ?? ''} 详情`} onClick={flip}>
          <ChevronDown />
        </button>
      )}
      {open && <div className="x">{p.children}</div>}
    </li>
  );
};

/** A tile holding a list. */
export const Section: React.FC<{
  title: string;
  note?: React.ReactNode;
  tick?: React.ReactNode;
  right?: React.ReactNode;
  /** Rows laid out in two columns, for this many rows. */
  two?: number;
  /** Wider figures, so that "at least" fits in front of them. */
  wide?: boolean;
  status?: boolean;
  /** Something between the heading and the rows, or under them. */
  before?: React.ReactNode;
  after?: React.ReactNode;
  children?: React.ReactNode;
}> = (p) => (
  <section className={`s${p.wide ? ' wide' : ''}`} role={p.status ? 'status' : undefined}>
    <header>
      {p.tick}
      <h2>{p.title}</h2>
      <span className="nt">{p.note}</span>
      {p.right}
    </header>
    {p.before}
    {React.Children.count(p.children) > 0 && (
      <ul className={p.two && p.two > 1 ? 'two' : undefined} style={p.two ? ({ '--n': Math.ceil(p.two / 2) } as React.CSSProperties) : undefined}>
        {p.children}
      </ul>
    )}
    {p.after}
  </section>
);

/** Two columns that end together; with nothing for one side the other takes the row. */
export const Cols: React.FC<{ left: React.ReactNode[]; right?: React.ReactNode[] }> = ({ left, right = [] }) => {
  const sides = [left.filter(Boolean), right.filter(Boolean)].filter((l) => l.length > 0);
  if (sides.length === 0) return null;
  return (
    <div className={`cols${sides.length === 1 ? ' one' : ''}`}>
      {sides.map((l, i) => (
        <div key={i}>{React.Children.toArray(l)}</div>
      ))}
    </div>
  );
};

/** A question in front of the page. Escape closes it, and focus starts on the safe answer. */
export const Dialog: React.FC<{ label: string; onClose: () => void; locked?: boolean; alert?: boolean; width?: number; children: React.ReactNode }> = (p) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('[data-safe]')?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !p.locked && p.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.locked, p.onClose]);
  // Outside the page, so its scrolling cannot clip the overlay.
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !p.locked && p.onClose()}>
      <div ref={box} className="dlg" role={p.alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={p.label} style={p.width ? { width: `min(${p.width}px, 100%)` } : undefined}>
        {p.children}
      </div>
    </div>,
    document.body
  );
};
