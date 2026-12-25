import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Check, LoaderCircle, Minus, RefreshCw, Trash2 } from 'lucide-react';
import type { JunkItem, JunkReport, JunkResult, JunkStep } from '../../electron/engine/types';
import { SpaceAnalysis } from '../components/SpaceAnalysis';
import { Banner, Dialog, Tick, fmtMb } from '../components/ui';

/** A clean from the moment it is confirmed until the person closes its result. */
interface Run {
  items: JunkItem[];
  steps: JunkStep[];
  result: JunkResult | null;
}

interface State {
  report: JunkReport | null;
  picked: Set<string>;
  scanning: boolean;
  /** The figures so far, while a measurement runs. */
  live: JunkItem[] | null;
  run: Run | null;
  error: string;
}

// Kept outside the component: leaving the page must not lose a measurement or a clean in progress.
let state: State = { report: null, picked: new Set(), scanning: false, live: null, run: null, error: '' };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cleaningNow = () => state.run !== null && state.run.result === null;

/** Something with nothing to delete has no row. Unknown sizes stay: Windows would not let them be read. */
const shown = (i: JunkItem) => i.fileCount > 0 || i.unknown;

/** Something was deleted while a measurement was running, so it has to be taken again. */
let again = false;

async function scan(keepError = false) {
  if (state.scanning) return;
  set({ scanning: true, live: null, ...(keepError ? {} : { error: '' }) });
  const off = window.iguard.onJunkScan((live) => set({ live }));
  try {
    const report = await window.iguard.junkScan();
    // Everything found starts ticked; the confirm dialog still lists it all before anything is deleted.
    set({ report, picked: new Set(report.items.filter(shown).map((i) => i.id)) });
  } catch (e) {
    set({ error: `统计失败：${message(e)}` });
  } finally {
    off();
    set({ scanning: false, live: null });
    if (again) {
      again = false;
      void scan(true);
    }
  }
}

/** The shortest a clean stays on screen, and the moment it is held once everything is ticked off. */
const SHORTEST_MS = 1200;
const HOLD_MS = 500;

async function clean(items: JunkItem[], onCleaned: () => void) {
  if (cleaningNow() || items.length === 0) return;
  set({ run: { items, steps: [], result: null }, error: '' });
  const off = window.iguard.onJunkProgress((steps) => state.run && set({ run: { ...state.run, steps } }));
  const began = Date.now();
  let failed = false;
  try {
    const result = await window.iguard.junkClean(items.map((i) => i.id));
    // A clean of a few files would otherwise flash past before it could be seen.
    await new Promise((r) => setTimeout(r, Math.max(HOLD_MS, SHORTEST_MS - (Date.now() - began))));
    if (state.run) set({ run: { ...state.run, result } });
    onCleaned();
  } catch (e) {
    failed = true;
    set({ run: null, error: `清理失败：${message(e)}` });
  } finally {
    off();
    // Measured again behind the result, so the new figures are ready when it is closed.
    void scan(failed);
  }
}

/** Something was cleaned from elsewhere, so the figures here are out of date. */
export function junkChanged() {
  if (state.scanning) again = true;
  else if (listeners.size > 0) void scan();
  else if (!cleaningNow()) set({ report: null, run: null });
}

/** Leftovers cost nothing to lose, caches have to be built again, the recycle bin holds the person's own files. */
const ORDER = ['leftover', 'cache', 'recycle'];
const ordered = (items: JunkItem[]) => [...items].sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || b.sizeMb - a.sizeMb);
const listed = (names: string[]) => names.join('、');

const total = (items: JunkItem[]) => items.reduce((a, i) => a + i.sizeMb, 0);
const figure = (mb: number) => (mb < 1 ? '不到 1 MB' : fmtMb(mb));
const size = (i: JunkItem) => (i.unknown ? '大小未知' : `${i.partial ? '至少 ' : ''}${figure(i.sizeMb)}`);
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

/** A figure that runs up to its new value instead of jumping there. */
function useRunningFigure(target: number): number {
  const [value, setValue] = React.useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (target <= from.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target;
      setValue(target);
      return;
    }
    const start = from.current;
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - began) / 260);
      from.current = start + (target - start) * t;
      setValue(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

/** Every kind being looked at, each ticking off as it finishes. */
const Scanning: React.FC<{ items: JunkItem[] }> = ({ items }) => (
  <section className="tile">
    {/* In the order they are looked at: sorting by size would shuffle the rows while they are read. */}
    <ul className="scangrid">
      {items.map((i) => {
        const found = i.fileCount > 0;
        return (
          <li key={i.id} className={i.measuring ? 'busy' : found || i.unknown ? 'hit' : 'none'}>
            {i.measuring ? <LoaderCircle className="spin" /> : <Check aria-hidden="true" />}
            <span className="grow truncate">{i.name}</span>
            <span className="num">{found ? (i.measuring ? figure(i.sizeMb) : size(i)) : i.measuring ? '' : i.unknown ? '读不到' : '无'}</span>
          </li>
        );
      })}
    </ul>
  </section>
);

/** A ring that says how far things are at a glance; it keeps turning while work goes on. */
const Dial: React.FC<{ value: number; busy?: boolean; done?: boolean; label: string; children: React.ReactNode }> = ({ value, busy, done, label, children }) => {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      className={`dial${busy ? ' busy' : ''}${done ? ' done' : ''}`}
      {...(busy ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent } : { 'aria-hidden': true })}
    >
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle className="track" cx="40" cy="40" r="35" />
        <circle className="fill" cx="40" cy="40" r="35" pathLength={100} style={{ strokeDashoffset: 100 - percent, opacity: percent === 0 ? 0 : 1 }} />
        {busy && <circle className="orbit" cx="40" cy="40" r="35" pathLength={100} />}
      </svg>
      <span className="mid">{children}</span>
    </div>
  );
};

const Drawn = () => (
  <svg className="drawn" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
  </svg>
);

/** The chosen items in the order they are cleaned, each filling up and ticking off. */
const Steps: React.FC<{ run: Run }> = ({ run }) => (
  <section className="tile">
    <ul className="steps">
      {run.items.map((i) => {
        const step = run.steps.find((x) => x.id === i.id);
        const st = run.result ? 'done' : (step?.state ?? 'waiting');
        const freed = step?.freedMb ?? 0;
        const share = st === 'done' ? 1 : i.sizeMb > 0 ? Math.min(1, freed / i.sizeMb) : 0;
        const failed = run.result?.failed.includes(i.name);
        const nothing = st === 'done' && (failed || (step?.files === 0 && step.skipped > 0));
        return (
          <li key={i.id} className={nothing ? 'done nothing' : st}>
            <i className="fill" style={{ transform: `scaleX(${st === 'running' ? share : 0})` }} />
            <span className="mark">{st === 'running' ? <LoaderCircle className="spin" /> : nothing ? <Minus aria-hidden="true" /> : st === 'done' ? <Check aria-hidden="true" /> : <b />}</span>
            <span className="grow truncate">{i.name}</span>
            <span className="sm mut left">{st === 'done' && !!step?.skipped && `${step.skipped.toLocaleString()} 个在使用`}</span>
            <span className="num">{st === 'waiting' ? size(i) : nothing ? '没清掉' : st === 'done' && step?.files === 0 ? '没有文件' : figure(freed)}</span>
          </li>
        );
      })}
    </ul>
  </section>
);

export const JunkPage: React.FC<{ onCleaned: () => void }> = ({ onCleaned }) => {
  const s = useSyncExternalStore(subscribe, () => state);
  const [asking, setAsking] = React.useState(false);

  useEffect(() => {
    if (!state.report) void scan();
  }, []);

  const { run, report } = s;
  const result = run?.result ?? null;
  const phase = run ? (result ? 'done' : 'cleaning') : s.scanning || (!report && !s.error) ? 'scanning' : report ? 'ready' : 'failed';

  const items = ordered((report?.items ?? []).filter(shown));
  const picked = items.filter((i) => s.picked.has(i.id));
  const pickedMb = total(picked);
  const allMb = total(items);
  const on = picked.length;
  // Counted before anything is deleted, so files that turn out to be in use make it less;
  // a folder too large to finish counting can make it more.
  const upTo = picked.some((i) => i.partial) ? '大约' : '最多';
  const openApps = [...new Set(picked.flatMap((i) => i.openApp ?? []))];

  const live = phase === 'scanning' ? (s.live ?? []) : [];
  const checked = live.filter((i) => !i.measuring).length;

  const steps = run?.steps ?? [];
  const cleaned = steps.filter((x) => x.state === 'done').length;
  const freedSoFar = steps.reduce((a, x) => a + x.freedMb, 0);
  // Measured by size, so one large cache does not count the same as an empty folder.
  const runMb = total(run?.items ?? []);
  const cleanedShare = !run
    ? 0
    : runMb > 0
      ? run.items.reduce((a, i) => {
          const step = steps.find((x) => x.id === i.id);
          return a + (step?.state === 'done' ? i.sizeMb : Math.min(step?.freedMb ?? 0, i.sizeMb));
        }, 0) / runMb
      : cleaned / run.items.length;

  const figureMb = useRunningFigure(phase === 'scanning' ? total(live) : phase === 'cleaning' ? freedSoFar : (result?.freedMb ?? 0));

  const flip = (ids: string[], on: boolean) => {
    const next = new Set(state.picked);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    set({ picked: next });
  };

  let title = '';
  let sub = s.error;
  if (phase === 'scanning') {
    title = figureMb >= 1 ? `已找到 ${fmtMb(figureMb)}` : '正在扫描…';
    sub = live.length ? `已查完 ${checked} / ${live.length} 类。只读取，不删除。` : '只读取，不删除。';
  } else if (phase === 'cleaning' && run) {
    title = figureMb >= 1 ? `已释放 ${fmtMb(figureMb)}` : '正在清理…';
    const now = run.items.find((i) => i.id === steps.find((x) => x.state === 'running')?.id);
    sub = now ? `正在清理${now.name}，已完成 ${cleaned} / ${run.items.length} 项。` : `已完成 ${cleaned} / ${run.items.length} 项。`;
  } else if (result) {
    title = result.deletedFiles === 0 ? '没有删掉任何文件' : result.freedMb < 1 ? '已清理' : `释放了 ${fmtMb(figureMb)}`;
    sub = [
      result.deletedFiles > 0 ? `删除了 ${result.deletedFiles.toLocaleString()} 个文件。` : '',
      result.skippedFiles > 0 ? `${result.skippedFiles.toLocaleString()} 个正在使用或没有权限，没有删。` : '',
      result.failed.length > 0 ? `${result.failed.join('、')}没有清掉。` : ''
    ].join('');
  } else if (phase === 'ready' && report) {
    title = picked.length > 0 ? (pickedMb >= 0.1 ? `${upTo}可释放 ${fmtMb(pickedMb)}` : `勾选了 ${picked.length} 项`) : items.length === 0 ? '没有可清理的内容' : '还没有勾选项目';
    sub = [
      s.error,
      report.cFreeGb === null ? '' : `C 盘剩余 ${report.cFreeGb} GB。`,
      report.log && report.log.lastFreedMb > 0 ? `上次清理 ${day(report.log.lastAt)}，释放 ${fmtMb(report.log.lastFreedMb)}。` : ''
    ].join('');
  } else title = '没能统计';

  const dial =
    phase === 'scanning' ? (
      <Dial value={live.length ? checked / live.length : 0} busy label="扫描进度">
        <b className="num">{live.length ? Math.round((checked / live.length) * 100) : 0}%</b>
      </Dial>
    ) : phase === 'cleaning' ? (
      <Dial value={cleanedShare} busy label="清理进度">
        <b className="num">{Math.round(cleanedShare * 100)}%</b>
      </Dial>
    ) : phase === 'done' ? (
      <Dial value={1} done label="清理完成">
        <Drawn />
      </Dial>
    ) : phase === 'ready' ? (
      // Nothing is under way, so the ring stays empty.
      <Dial value={0} label="">
        {items.length === 0 ? <Check /> : <Trash2 />}
      </Dial>
    ) : undefined;

  return (
    <div className="col">
      <Banner
        lead={dial}
        title={title}
        sub={sub}
        // Figures change several times a second while work goes on; only where it ends up is announced.
        status={phase === 'ready' || phase === 'done' || phase === 'failed'}
        actions={
          phase === 'ready' ? (
            <>
              <button className="btn big" onClick={() => scan()}>
                <RefreshCw />
                重新统计
              </button>
              {items.length > 0 && (
                <button className="btn pri big" onClick={() => setAsking(true)} disabled={picked.length === 0}>
                  <Trash2 />
                  清理勾选项
                </button>
              )}
            </>
          ) : phase === 'done' ? (
            <button className="btn pri big" onClick={() => set({ run: null })}>
              完成
            </button>
          ) : phase === 'failed' ? (
            <button className="btn big" onClick={() => scan()}>
              <RefreshCw />
              重新统计
            </button>
          ) : undefined
        }
      />

      {phase === 'scanning' && live.length > 0 && <Scanning items={live} />}

      {run && (
        <div className="col enter">
          <Steps run={run} />
        </div>
      )}

      {phase === 'ready' && report && (
        <div className="col enter">
          {items.length > 0 && (
            <section className="tile">
              <div className="row grouphead">
                <Tick state={on === 0 ? false : on === items.length ? true : 'mixed'} label="全选" onClick={() => flip(items.map((i) => i.id), on !== items.length)} />
                <h2 className="grow">{on === items.length ? `全部 ${items.length} 项` : `已选 ${on} / ${items.length} 项`}</h2>
                <b className="num">{fmtMb(allMb)}</b>
              </div>
              <ul className="list">
                {items.map((i) => (
                  <li key={i.id} className={s.picked.has(i.id) ? undefined : 'off'}>
                    <Tick state={s.picked.has(i.id)} label={`清理 ${i.name}`} onClick={() => flip([i.id], !s.picked.has(i.id))} />
                    <div className="grow">
                      <h3>{i.name}</h3>
                      <p className="sm mut">
                        {i.description}
                        {i.consequence}
                      </p>
                      {(i.openApp || i.stuck) && <p className="sm warnt">{i.openApp ? `${i.openApp} 还在运行，退出后才能清干净。` : '上次清理时正在使用，没清掉。'}</p>}
                    </div>
                    <b className={`num${i.unknown ? ' mut' : ''}`}>{size(i)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.installers.length > 0 && (
            <section className="tile">
              <div className="row between">
                <h2>下载里的安装包（{report.installers.length}）</h2>
                <b className="num">{fmtMb(report.installers.reduce((a, f) => a + f.sizeMb, 0))}</b>
              </div>
              <p className="sm mut">超过 7 天的。这些是你的文件，iGuard 不删除。</p>
              <ul className="list">
                {report.installers.slice(0, 8).map((f) => (
                  <li key={f.path}>
                    <h3 className="grow truncate" title={f.path}>
                      {f.name}
                    </h3>
                    <b className="num">{fmtMb(f.sizeMb)}</b>
                    <button className="btn" onClick={() => window.iguard.showInFolder(f.path)} aria-label={`打开 ${f.name} 的位置`}>
                      打开位置
                    </button>
                  </li>
                ))}
              </ul>
              {report.installers.length > 8 && <p className="sm mut">另外 {report.installers.length - 8} 个较小的没有列出。</p>}
            </section>
          )}
        </div>
      )}

      {/* Stays in place during a rescan, so an analysis on screen is not thrown away. */}
      {report && !run && <SpaceAnalysis />}

      {asking && (
        <Dialog label="清理这些内容？" onClose={() => setAsking(false)} alert width={460}>
          <h2>{pickedMb >= 0.1 ? `清理 ${picked.length} 项，${upTo}释放 ${fmtMb(pickedMb)}？` : `清理 ${picked.length} 项？`}</h2>
          <ul className="list body tight">
            {picked.map((i) => (
              <li key={i.id}>
                <span className="grow">{i.name}</span>
                <span className="num">{size(i)}</span>
              </li>
            ))}
          </ul>
          <p>
            删掉的文件不能找回。
            {picked.some((i) => i.group === 'cache') && '缓存清掉后，下次用到要重新下载或生成。'}
            {picked.some((i) => i.group === 'recycle') && '回收站里的文件会永久删除。'}
          </p>
          {openApps.length > 0 && <p className="warnt">{listed(openApps)} 还在运行，先退出能清得更多。</p>}
          <div className="acts">
            <button data-safe className="btn" onClick={() => setAsking(false)}>
              取消
            </button>
            <button
              className="btn pri"
              onClick={() => {
                setAsking(false);
                void clean(picked, onCleaned);
              }}
            >
              清理
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
};
