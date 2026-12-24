import React, { useEffect, useRef } from 'react';
import { Check, Minus } from 'lucide-react';

/** Building blocks of the dark-tile design. Their looks live in src/index.css. */

export const fmtMb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

const share = (v: number, max: number) => (max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0);

export const Bar: React.FC<{ value: number; max: number; hi?: boolean; tall?: boolean }> = ({ value, max, hi, tall }) => (
  <div className={`bar${tall ? ' tall' : ''}`} aria-hidden="true">
    {value > 0 && <i className={hi ? 'hi' : undefined} style={{ width: `${share(value, max)}%` }} />}
  </div>
);

export const Lane: React.FC<{ name: string; value: number; max: number; label: string; hi?: boolean }> = ({ name, value, max, label, hi }) => (
  <div className="lane">
    <span title={name}>{name}</span>
    <Bar value={value} max={max} hi={hi} />
    {/* Mint means something is won back, so a program holding nothing is not coloured. */}
    <span className={`num${value < 1 ? ' mut' : hi ? ' acct' : ''}`}>{label}</span>
  </div>
);

export interface Part {
  key: string;
  name: string;
  value: number;
  hi?: boolean;
}

/** One strip, one segment per program; its length is what that program holds. */
export const Strip: React.FC<{ parts: Part[]; max: number; label: string }> = ({ parts, max, label }) => {
  const sum = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="strip" role="img" aria-label={label}>
      <span style={{ width: `${share(sum, max)}%` }}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <i key={p.key} className={p.hi ? 'hi' : undefined} style={{ flex: `${p.value} 1 0` }} title={`${p.name} ${fmtMb(p.value)}`} />
          ))}
      </span>
    </div>
  );
};

export const SegBar: React.FC<{ parts: { key: string; value: number; tone: string; title?: string }[]; total?: number; label: string }> = ({ parts, total, label }) => {
  const sum = total ?? parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="seg-bar" role="img" aria-label={label}>
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <i key={p.key} className={p.tone} style={{ width: `${share(p.value, sum)}%` }} title={p.title} />
        ))}
    </div>
  );
};

/** A large tick box that can also be half ticked. */
export const Tick: React.FC<{ state: boolean | 'mixed'; label: string; onClick: () => void; disabled?: boolean }> = ({ state, label, onClick, disabled }) => (
  <button type="button" className="chk" role="checkbox" aria-checked={state} aria-label={label} onClick={onClick} disabled={disabled}>
    <span>{state === true ? <Check aria-hidden="true" /> : state === 'mixed' ? <Minus aria-hidden="true" /> : null}</span>
  </button>
);

export const Switch: React.FC<{ on: boolean; label: string; onClick: () => void; disabled?: boolean; title?: string }> = ({ on, label, onClick, disabled, title }) => (
  <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} title={title} onClick={onClick} disabled={disabled} />
);

/** A button that puts something on the to-do list; nothing happens until the list is confirmed. */
export const QueueButton: React.FC<{ queued: boolean; idle: string; undo: string; label: string; onClick: () => void; disabled?: boolean; title?: string }> = (p) => (
  <button type="button" className={`btn${p.queued ? ' on' : ''}`} aria-pressed={p.queued} aria-label={p.label} onClick={p.onClick} disabled={p.disabled} title={p.title}>
    {p.queued && <Check aria-hidden="true" />}
    {p.queued ? p.undo : p.idle}
  </button>
);

export const Empty: React.FC<{ icon: React.ReactNode; title?: string; children?: React.ReactNode }> = ({ icon, title, children }) => (
  <div className="empty">
    {icon}
    {title && <b>{title}</b>}
    {children}
  </div>
);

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
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !p.locked && p.onClose()}>
      <div ref={box} className="dlg" role={p.alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={p.label} style={p.width ? { width: `min(${p.width}px, 100%)` } : undefined}>
        {p.children}
      </div>
    </div>
  );
};

/** The first card of a page: one sentence on the left, its buttons on the right, anything wider below. */
export const Banner: React.FC<{ title: string; sub?: React.ReactNode; bad?: boolean; status?: boolean; tall?: boolean; actions?: React.ReactNode; children?: React.ReactNode }> = (p) => (
  <section className="tile banner" role={p.status ? 'status' : undefined}>
    <div className="grow">
      <h1 className={p.bad ? 'badt' : undefined}>{p.title}</h1>
      {p.sub && <p>{p.sub}</p>}
    </div>
    {p.actions && <div className="acts">{p.actions}</div>}
    {p.children}
  </section>
);
