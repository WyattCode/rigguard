import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Check, RefreshCw, Trash2 } from 'lucide-react';
import type { JunkItem, JunkReport, JunkResult, JunkStep } from '../../electron/engine/types';
import { SpaceAnalysis } from '../components/SpaceAnalysis';
import { Top, driveGauge, sized, useQuickFacts, type Figure, type Gauge } from '../components/Top';
import { Cols, Dialog, Row, Section, StateIcon, Tick, fmtMb } from '../components/ui';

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

/** Unticked by hand. Measuring again must not tick them back: an emptied recycle bin cannot be undone. */
const unticked = new Set<string>();

async function scan(keepError = false) {
  if (state.scanning) return;
  set({ scanning: true, live: null, ...(keepError ? {} : { error: '' }) });
  const off = window.iguard.onJunkScan((live) => set({ live }));
  try {
    const report = await window.iguard.junkScan();
    // Everything found starts ticked, except what the person unticked since iGuard was opened; the confirm dialog still lists it all before anything is deleted.
    set({ report, picked: new Set(report.items.filter((i) => shown(i) && !unticked.has(i.id)).map((i) => i.id)) });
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
    // A covered window draws no frames, and the figure must not be left at its old value.
    const settle = window.setTimeout(() => {
      from.current = target;
      setValue(target);
    }, 400);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [target]);
  return value;
}

/** Every kind being looked at, each ticking off as it finishes. */
const Scanning: React.FC<{ items: JunkItem[] }> = ({ items }) => {
  const max = Math.max(1, ...items.map((i) => i.sizeMb));
  return (
    // In the order they are looked at: sorting by size would shuffle the rows while they are read.
    <Section title="正在扫描" note="只读取，不删除" two={items.length} wide>
      {items.map((i, n) => {
        const found = i.fileCount > 0;
        return (
          <Row
            key={i.id}
            name={i.name}
            icon={<StateIcon state={i.measuring ? 'doing' : found || i.unknown ? 'done' : 'nothing'} />}
            bar={found ? i.sizeMb / max : 0}
            value={found ? i.measuring ? figure(i.sizeMb) : size(i) : <small>{i.measuring ? '正在查' : i.unknown ? '读不到' : '无'}</small>}
            top={items.length > 1 && n === Math.ceil(items.length / 2)}
          />
        );
      })}
    </Section>
  );
};

/** The chosen items in the order they are cleaned, each filling up and ticking off. */
const Steps: React.FC<{ run: Run }> = ({ run }) => (
  <Section title={run.result ? '清理结果' : '正在清理'} two={run.items.length} wide>
    {run.items.map((i, n) => {
      const step = run.steps.find((x) => x.id === i.id);
      const st = run.result ? 'done' : (step?.state ?? 'waiting');
      const freed = step?.freedMb ?? 0;
      const failed = run.result?.failed.includes(i.name);
      const nothing = st === 'done' && (failed || (step?.files === 0 && step.skipped > 0));
      return (
        <Row
          key={i.id}
          name={i.name}
          icon={<StateIcon state={nothing ? 'nothing' : st === 'done' ? 'done' : st === 'running' ? 'doing' : 'todo'} />}
          sub={st === 'done' && !!step?.skipped && `${step.skipped.toLocaleString()} 个在使用`}
          bar={nothing ? 0 : st === 'done' ? 1 : i.sizeMb > 0 ? freed / i.sizeMb : 0}
          value={st === 'waiting' ? <small>{size(i)}</small> : nothing ? <small>没清掉</small> : st === 'done' && step?.files === 0 ? <small>没有文件</small> : figure(freed)}
          top={run.items.length > 1 && n === Math.ceil(run.items.length / 2)}
        />
      );
    })}
  </Section>
);

export const JunkPage: React.FC<{ onCleaned: () => void }> = ({ onCleaned }) => {
  const s = useSyncExternalStore(subscribe, () => state);
  const [asking, setAsking] = React.useState(false);
  const facts = useQuickFacts();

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
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
      if (on) unticked.delete(id);
      else unticked.add(id);
    }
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
    sub = now ? `正在清理${now.name}。` : '';
  } else if (result) {
    title = result.deletedFiles === 0 ? '没有删掉任何文件' : result.freedMb < 1 ? '已清理' : `释放了 ${fmtMb(figureMb)}`;
    sub = [
      result.skippedFiles > 0 ? `${result.skippedFiles.toLocaleString()} 个正在使用或没有权限，没有删。` : '',
      result.failed.length > 0 ? `${result.failed.join('、')}没有清掉。` : ''
    ].join('');
  } else if (phase === 'ready' && report) {
    title = picked.length > 0 ? (pickedMb >= 0.1 ? `${upTo}可释放 ${fmtMb(pickedMb)}` : `勾选了 ${picked.length} 项`) : items.length === 0 ? '没有可清理的内容' : '还没有勾选项目';
    sub = s.error;
  } else title = '没能统计';

  const percent = (share: number): Gauge => ({ value: String(Math.round(share * 100)), unit: '%', share, label: '已完成' });
  const gauge =
    phase === 'scanning'
      ? percent(live.length ? checked / live.length : 0)
      : phase === 'cleaning'
        ? percent(cleanedShare)
        : result
          ? { ...sized(figureMb), share: result.deletedFiles > 0 ? 1 : 0, label: '已释放' }
          : // A ring of what is ticked is always full; how much room the drive has left is what cleaning is for.
            (driveGauge(facts) ??
            (phase === 'ready' && items.length > 0
              ? on > 0 && pickedMb < 0.1
                ? { value: String(on), unit: '项', share: on / items.length, label: '已勾选' }
                : { ...sized(pickedMb), share: allMb >= 0.1 ? pickedMb / allMb : 0, label: '勾选的大小' }
              : undefined));
  // While cleaning and after it, the last time is this time; the old figure would only confuse.
  const log = !run && report?.log && report.log.lastFreedMb > 0 ? report.log : null;
  const drive = driveGauge(facts);
  const figures: Figure[] = [
    ...(phase === 'ready' && items.length > 0 ? [{ label: '已勾选', value: on, unit: `/ ${items.length} 项` }] : []),
    ...(gauge?.label !== 'C 盘剩余' && drive ? [{ label: drive.label, value: drive.value, unit: drive.unit, note: `共 ${Math.round(facts!.cTotalGb)} GB`, warn: drive.warn }] : []),
    ...(run && !result ? [{ label: '已清理', value: cleaned, unit: `/ ${run.items.length} 项` }] : []),
    ...(result && result.deletedFiles > 0 ? [{ label: '删除的文件', value: result.deletedFiles.toLocaleString(), unit: '个' }] : []),
    ...(log ? [{ label: '上次清理', ...sized(log.lastFreedMb), note: day(log.lastAt) }] : [])
  ].slice(0, 2);
  const max = Math.max(1, ...items.map((i) => i.sizeMb));

  return (
    <>
      <Top
        title={title}
        sub={sub}
        gauge={gauge}
        figures={figures}
        busy={phase === 'scanning' || phase === 'cleaning'}
        done={Boolean(result && result.deletedFiles > 0)}
        // Figures change several times a second while work goes on; only where it ends up is announced.
        status={phase === 'ready' || phase === 'done' || phase === 'failed'}
        actions={
          phase === 'ready' ? (
            <>
              {items.length > 0 && (
                <button className="btn pri big" onClick={() => setAsking(true)} disabled={on === 0}>
                  <Trash2 />
                  {on > 0 ? `清理勾选的 ${on} 项` : '先勾选要清理的'}
                </button>
              )}
              <button className="btn big" onClick={() => scan()}>
                <RefreshCw />
                重新统计
              </button>
            </>
          ) : phase === 'done' ? (
            <button className="btn pri big" onClick={() => set({ run: null })}>
              <Check />
              完成
            </button>
          ) : phase === 'failed' ? (
            <button className="btn pri big" onClick={() => scan()}>
              <RefreshCw />
              重新统计
            </button>
          ) : undefined
        }
      />

      {phase === 'scanning' && live.length > 0 && <Cols left={[<Scanning key="scan" items={live} />]} />}
      {run && <Cols left={[<Steps key="steps" run={run} />]} />}

      {phase === 'ready' && report && (
        <Cols
          left={[
            items.length > 0 && (
              <Section
                key="items"
                title="可以清理的"
                note={on === items.length ? `${on} 项，全部勾选` : `${items.length} 项，勾选了 ${on} 项`}
                wide
                two={items.length}
                tick={<Tick state={on === 0 ? false : on === items.length ? true : 'mixed'} label="全选" onClick={() => flip(items.map((i) => i.id), on !== items.length)} />}
              >
                {items.map((i, n) => (
                  <Row
                    key={i.id}
                    name={i.name}
                    top={items.length > 1 && n === Math.ceil(items.length / 2)}
                    off={!s.picked.has(i.id)}
                    tick={<Tick state={s.picked.has(i.id)} label={`清理 ${i.name}`} onClick={() => flip([i.id], !s.picked.has(i.id))} />}
                    sub={i.openApp ? `${i.openApp} 还在运行，退出后才能清干净` : i.stuck ? '上次清理时正在使用，没清掉' : i.consequence.replace(/。$/, '')}
                    warn={Boolean(i.openApp || i.stuck || i.group === 'recycle')}
                    bar={i.sizeMb / max}
                    value={i.unknown ? <small>大小未知</small> : size(i)}
                  >
                    <p>{i.description}</p>
                    <p>
                      {i.fileCount > 0 && `${i.fileCount.toLocaleString()} 个文件。`}
                      {i.consequence}
                    </p>
                  </Row>
                ))}
              </Section>
            ),
            report.installers.length > 0 && (
              <Section
                key="installers"
                title="下载里的安装包"
                note="你的文件，iGuard 不删除"
                after={report.installers.length > 8 && <p className="foot">另外 {report.installers.length - 8} 个较小的没有列出。</p>}
              >
                {report.installers.slice(0, 8).map((f) => (
                  <Row
                    key={f.path}
                    name={f.name}
                    label={f.path}
                    sub={`${fmtMb(f.sizeMb)}，下载超过 7 天`}
                    control={
                      <button className="btn" onClick={() => window.iguard.showInFolder(f.path)} aria-label={`打开 ${f.name} 的位置`}>
                        打开位置
                      </button>
                    }
                  />
                ))}
              </Section>
            ),
            <SpaceAnalysis key="space" />
          ]}
        />
      )}

      {asking && (
        <Dialog label="清理这些内容？" onClose={() => setAsking(false)} alert width={460}>
          <h2>{pickedMb >= 0.1 ? `清理 ${on} 项，${upTo}释放 ${fmtMb(pickedMb)}？` : `清理 ${on} 项？`}</h2>
          <ul className="dl">
            {picked.map((i) => (
              <li key={i.id}>
                <span>{i.name}</span>
                <b className="num">{size(i)}</b>
              </li>
            ))}
          </ul>
          <p>
            删掉的文件不能找回。
            {picked.some((i) => i.group === 'cache') && '缓存清掉后，下次用到要重新下载或生成。'}
            {picked.some((i) => i.group === 'recycle') && '回收站里的文件会永久删除。'}
          </p>
          {openApps.length > 0 && <p className="warnt">{openApps.join('、')} 还在运行，先退出能清得更多。</p>}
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
    </>
  );
};
