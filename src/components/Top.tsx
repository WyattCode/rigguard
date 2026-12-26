import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { QuickFacts, ScanPart } from '../../electron/engine/types';
import { Cols, Row, Section, StateIcon, fmtMb } from './ui';

/** The first row of every page: what this page has to say, one ring, two small figures. */

export interface Gauge {
  value: string;
  unit?: string;
  /** How much of the ring is filled, 0 to 1. */
  share: number;
  label: string;
  warn?: boolean;
}

export interface Figure {
  label: string;
  value: React.ReactNode;
  unit?: string;
  note?: string;
  warn?: boolean;
}

/** "3.5 GB" as a figure and its unit, for the ring. */
export function sized(mb: number): { value: string; unit: string } {
  if (mb > 0 && mb < 0.5) return { value: '<1', unit: 'MB' };
  const [value, unit] = fmtMb(mb).split(' ');
  return { value, unit };
}

// Kept between pages, so the figures do not blink when another page opens.
let lastFacts: QuickFacts | null = null;

export function useQuickFacts(): QuickFacts | null {
  const [facts, setFacts] = useState(lastFacts);
  useEffect(() => {
    // The first reading is taken even before the window shows, so no page opens on dashes.
    const read = (first?: boolean) => {
      if (document.hidden && first !== true && lastFacts) return;
      window.iguard
        .quickFacts()
        .then((f) => setFacts((lastFacts = f)))
        .catch(() => {});
    };
    read(true);
    const t = window.setInterval(read, 5000);
    const seen = () => read();
    document.addEventListener('visibilitychange', seen);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);
  return facts;
}

/** Always one decimal, so the same figure does not change shape between pages. */
const gb1 = (v: number) => (v >= 100 ? String(Math.round(v)) : v.toFixed(1));

export const memoryGauge = (f: QuickFacts | null): Gauge => {
  const share = f && f.totalRamGb > 0 ? f.freeRamGb / f.totalRamGb : 0;
  return { value: f ? gb1(f.freeRamGb) : '—', unit: f ? 'GB' : '', share, label: '可用内存', warn: Boolean(f) && share < 0.15 };
};

export const memoryFigure = (f: QuickFacts | null): Figure => ({
  label: '可用内存',
  value: f ? gb1(f.freeRamGb) : '—',
  unit: f ? 'GB' : '',
  note: f ? `共 ${Math.round(f.totalRamGb)} GB` : '',
  warn: Boolean(f && f.freeRamGb / f.totalRamGb < 0.15)
});

export const uptimeFigure = (f: QuickFacts | null): Figure => {
  const hours = f?.uptimeHours ?? 0;
  const since = new Date(Date.now() - hours * 3600_000);
  return {
    label: '已开机',
    value: !f ? '—' : hours >= 24 ? Math.floor(hours / 24) : Math.max(1, Math.round(hours)),
    unit: !f ? '' : hours >= 24 ? '天' : '小时',
    note: !f ? '' : `${since.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}开机`
  };
};

export const driveGauge = (f: QuickFacts | null): Gauge | undefined => {
  if (!f || f.cTotalGb <= 0) return undefined;
  const share = f.cFreeGb / f.cTotalGb;
  return { value: String(Math.round(f.cFreeGb)), unit: 'GB', share, label: 'C 盘剩余', warn: Boolean(f.cLow) };
};

/** Memory and the C: drive, or what is left of the two when the ring already shows one of them. */
function usualFigures(f: QuickFacts | null, ring: string): Figure[] {
  const drive: Figure[] = f && f.cTotalGb <= 0 ? [] : [{ label: 'C 盘剩余', value: f ? Math.round(f.cFreeGb) : '—', unit: f ? 'GB' : '', note: f ? `共 ${Math.round(f.cTotalGb)} GB` : '' }];
  return [memoryFigure(f), ...drive, uptimeFigure(f)].filter((x) => x.label !== ring).slice(0, 2);
}

const Ring: React.FC<{ gauge: Gauge; busy?: boolean; done?: boolean }> = ({ gauge, busy, done }) => {
  const share = Math.max(0, Math.min(1, gauge.share || 0));
  const percent = Math.round(share * 100);
  return (
    <div
      className={`dial${gauge.warn ? ' warn' : ''}${done ? ' done' : ''}`}
      {...(busy ? { role: 'progressbar', 'aria-label': gauge.label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent } : {})}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="track" cx="50" cy="50" r="45.5" />
        {/* A round end would leave a dot on an empty ring. */}
        <circle className="fill" cx="50" cy="50" r="45.5" pathLength={100} style={{ strokeDashoffset: 100 - share * 100, opacity: share < 0.004 ? 0 : 1 }} />
        {busy && <circle className="orbit" cx="50" cy="50" r="52.4" pathLength={100} />}
      </svg>
      <div className="dn">
        <span className="num">
          <b>{gauge.value}</b>
          {gauge.unit && <i>{gauge.unit}</i>}
        </span>
        <em>{gauge.label}</em>
      </div>
    </div>
  );
};

export const Top: React.FC<{
  title: string;
  sub?: React.ReactNode;
  bad?: boolean;
  status?: boolean;
  /** Buttons, the main one first. */
  actions?: React.ReactNode;
  gauge?: Gauge;
  figures?: Figure[];
  busy?: boolean;
  done?: boolean;
}> = (p) => {
  const facts = useQuickFacts();
  const gauge = p.gauge ?? memoryGauge(facts);
  const figures = p.figures ?? usualFigures(facts, gauge.label);
  return (
    <div className={`top${figures.length === 0 ? ' nofig' : ''}`}>
      <section className="tile hero" role={p.status ? 'status' : undefined}>
        <h1 className={p.bad ? 'badt' : undefined}>{p.title}</h1>
        {p.sub && <div className="say">{p.sub}</div>}
        {p.actions && <div className="ax">{p.actions}</div>}
      </section>
      <section className="tile rg">
        <Ring gauge={gauge} busy={p.busy} done={p.done} />
      </section>
      {figures.length > 0 && (
      <div className="tt">
        {figures.map((f) => (
          <section key={f.label} className="tile tl">
            <span>{f.label}</span>
            <div className={`num${f.warn ? ' warnt' : ''}`}>
              <b>{f.value}</b>
              {f.unit && <i>{f.unit}</i>}
            </div>
            {f.note && <em>{f.note}</em>}
          </section>
        ))}
      </div>
      )}
    </div>
  );
};

/** The first row of a page that has no figure of its own: its name, one line, and its buttons. */
export const Head: React.FC<{ title: string; sub?: React.ReactNode; bad?: boolean; status?: boolean; actions?: React.ReactNode }> = (p) => (
  <header className="head" role={p.status ? 'status' : undefined}>
    <div>
      <h1 className={p.bad ? 'badt' : undefined}>{p.title}</h1>
      {p.sub && <div className="say">{p.sub}</div>}
    </div>
    {p.actions && <div className="ax">{p.actions}</div>}
  </header>
);

// Reading the computer: the home page's check, and the pages that need its figures. ---------------
const PARTS: [ScanPart, string][] = [
  ['startup', '开机启动'],
  ['programs', '后台程序'],
  ['settings', '系统设置'],
  ['disks', '硬盘健康']
];

// When the running check began, so changing pages does not start the seconds over.
let began = Date.now();
export const checkBegan = () => {
  began = Date.now();
};
const elapsed = () => Math.floor((Date.now() - began) / 1000);

/** Each part is ticked off when the scan says it is finished. */
export const Reading: React.FC<{ title: string; figures?: Figure[]; actions?: React.ReactNode }> = ({ title, figures, actions }) => {
  const [secs, setSecs] = useState(elapsed);
  const [done, setDone] = useState<ScanPart[]>([]);
  useEffect(() => window.iguard.onScanPart(setDone), []);
  useEffect(() => {
    const t = window.setInterval(() => setSecs(elapsed()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const share = done.length / PARTS.length;
  return (
    <>
      <Top
        title={title}
        sub={
          <>
            {secs < 20 ? '只检查不改动，大约 10 秒。' : '比平时慢，请稍等。'}
            <span aria-hidden="true">已用 {secs} 秒。</span>
          </>
        }
        busy
        gauge={{ value: String(Math.round(share * 100)), unit: '%', share, label: '已完成' }}
        figures={figures}
        actions={actions}
      />
      <Cols
        left={[
          <Section key="parts" title="正在查这四项" status>
            {PARTS.map(([id, label]) => (
              <Row key={id} name={label} icon={<StateIcon state={done.includes(id) ? 'done' : 'doing'} />} control={<span className="mut">{done.includes(id) ? '查完了' : '正在查'}</span>} />
            ))}
          </Section>
        ]}
      />
    </>
  );
};

/** The same, when it did not work. */
export const NotRead: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <Top
    bad
    title="没能读到电脑的状态"
    sub="什么都没有改动。再试一次；还不行就重启电脑后再试。"
    actions={
      <button className="btn pri big" onClick={onRetry}>
        <RefreshCw />
        再试一次
      </button>
    }
  />
);
