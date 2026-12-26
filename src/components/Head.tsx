import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { QuickFacts, ScanPart } from '../../electron/engine/types';
import { Row, Section, StateIcon } from './ui';

// Kept between pages, so the figures do not blink when another page opens.
let lastFacts: QuickFacts | null = null;

export function useQuickFacts(): QuickFacts | null {
  const [facts, setFacts] = useState(lastFacts);
  useEffect(() => {
    // The first reading is taken even before the window shows, so nothing opens empty.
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
            {secs < 20 ? '只检查不改动，大约 10 秒。' : '比平时慢，请稍等。'}
            <span aria-hidden="true">已用 {secs} 秒。</span>
          </>
        }
        busy={done.length / PARTS.length}
        actions={actions}
      />
      <Section title="正在查这四项" status>
        {PARTS.map(([id, label]) => (
          <Row key={id} name={label} icon={<StateIcon state={done.includes(id) ? 'done' : 'doing'} />} control={<span className="mut">{done.includes(id) ? '查完了' : '正在查'}</span>} />
        ))}
      </Section>
    </>
  );
};

/** The same, when it did not work. */
export const NotRead: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <Head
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
