import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import type { QuickFacts, ScanPart } from '../../electron/engine/types';
import { Row, Section, StateIcon } from './ui';

// Kept between pages, so the figures do not blink when another page opens. One timer serves every page.
let lastFacts: QuickFacts | null = null;
const factListeners = new Set<() => void>();
let factsTimer: number | null = null;
let factsReading = false;

function refreshFacts(first?: boolean): void {
  if (factsReading) return;
  // The first reading is taken even before the window shows, so nothing opens empty.
  if (document.hidden && first !== true && lastFacts) return;
  factsReading = true;
  window.iguard
    .quickFacts()
    .then((f) => {
      lastFacts = f;
      factListeners.forEach((l) => l());
    })
    .catch(() => {})
    .finally(() => {
      factsReading = false;
    });
}

const onFactsVisible = () => refreshFacts();

function subscribeFacts(listener: () => void): () => void {
  factListeners.add(listener);
  if (factListeners.size === 1) {
    refreshFacts(true);
    factsTimer = window.setInterval(() => refreshFacts(), 5000);
    document.addEventListener('visibilitychange', onFactsVisible);
  }
  return () => {
    factListeners.delete(listener);
    if (factListeners.size === 0) {
      if (factsTimer !== null) window.clearInterval(factsTimer);
      factsTimer = null;
      document.removeEventListener('visibilitychange', onFactsVisible);
    }
  };
}

export function useQuickFacts(): QuickFacts | null {
  return useSyncExternalStore(subscribeFacts, () => lastFacts);
}

/** "已开机 14 小时。" */
export function uptimeText(f: QuickFacts | null): string {
  if (!f) return '';
  const hours = f.uptimeHours;
  return `已开机 ${hours >= 24 ? `${Math.floor(hours / 24)} 天` : `${Math.max(1, Math.round(hours))} 小时`}。`;
}

/** The first lines of a page: what it has to say, its buttons, and how far along it is while it works. */
export const Head: React.FC<{
  title: string;
  sub?: React.ReactNode;
  bad?: boolean;
  /** Read out when it changes. */
  status?: boolean;
  /** Buttons, the main one first. */
  actions?: React.ReactNode;
  /** Set while something is under way: how much of it is done, 0 to 1. */
  busy?: number;
}> = (p) => (
  <>
    <header className="head" role={p.status ? 'status' : undefined}>
      <div>
        <h1 className={p.bad ? 'badt' : undefined}>{p.title}</h1>
        {p.sub && <div className="say">{p.sub}</div>}
      </div>
      {p.actions && <div className="ax">{p.actions}</div>}
    </header>
    {p.busy !== undefined && (
      <div className="busy" role="progressbar" aria-label="已完成" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.busy * 100)}>
        <i style={{ width: `${Math.max(0, Math.min(1, p.busy)) * 100}%` }} />
      </div>
    )}
  </>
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
export const Reading: React.FC<{ title: string; actions?: React.ReactNode }> = ({ title, actions }) => {
  const [secs, setSecs] = useState(elapsed);
  const [done, setDone] = useState<ScanPart[]>([]);
  useEffect(() => window.iguard.onScanPart(setDone), []);
  useEffect(() => {
    const t = window.setInterval(() => setSecs(elapsed()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <>
      <Head
        title={title}
        sub={
          <>
            {secs < 20 ? '仅读取，不做更改，约需 10 秒。' : '耗时较长，请稍候。'}
            <span aria-hidden="true">已用 {secs} 秒。</span>
          </>
        }
        busy={done.length / PARTS.length}
        actions={actions}
      />
      <Section title="检查进度" status>
        {PARTS.map(([id, label]) => (
          <Row key={id} name={label} icon={<StateIcon state={done.includes(id) ? 'done' : 'doing'} />} control={<span className="mut">{done.includes(id) ? '已完成' : '检查中'}</span>} />
        ))}
      </Section>
    </>
  );
};

/** The same, when it did not work. */
export const NotRead: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <Head
    bad
    title="读取系统状态失败"
    sub="系统未做任何更改。请重试，若仍失败，请重启电脑后再试。"
    actions={
      <button className="btn pri big" onClick={onRetry}>
        <RefreshCw />
        重试
      </button>
    }
  />
);
