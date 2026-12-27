import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Check, RefreshCw, Trash2 } from 'lucide-react';
import type { JunkItem, JunkReport, JunkResult, JunkStep } from '../../electron/engine/types';
import { SpaceAnalysis } from '../components/SpaceAnalysis';
import { Head, useQuickFacts } from '../components/Head';
import { useRoom } from '../components/useRoom';
import { Strip } from '../components/Strip';
import type { Slice } from '../lib/memory';
import { Dialog, Row, Section, StateIcon, Tick, fmtMb } from '../components/ui';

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
    // Everything found starts ticked, except what the person unticked since iSweep was opened; the confirm dialog still lists it all before anything is deleted.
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

/** Biggest first, the same order as the bar in the header; what could not be measured comes last. */
const ordered = (items: JunkItem[]) => [...items].sort((a, b) => b.sizeMb - a.sizeMb || Number(a.unknown ?? false) - Number(b.unknown ?? false));

const total = (items: { sizeMb: number }[]) => items.reduce((a, i) => a + i.sizeMb, 0);
const figure = (mb: number) => (mb < 1 ? '< 1 MB' : fmtMb(mb));
// Only partly measured and next to nothing so far: there is no figure to give.
const size = (i: JunkItem) => (i.unknown || (i.partial && i.sizeMb < 1) ? '大小未知' : `${i.partial ? '至少 ' : ''}${figure(i.sizeMb)}`);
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
    <Section title="正在扫描" note="仅读取，不删除文件" wide>
      {items.map((i) => {
        const found = i.fileCount > 0;
        return (
          <Row
            key={i.id}
            name={i.name}
            icon={<StateIcon state={i.measuring ? 'doing' : found || i.unknown ? 'done' : 'nothing'} />}
            bar={found ? i.sizeMb / max : 0}
            value={found ? i.measuring ? figure(i.sizeMb) : size(i) : <small>{i.measuring ? '扫描中' : i.unknown ? '无法读取' : '无'}</small>}
          />
        );
      })}
    </Section>
  );
};

/** The chosen items in the order they are cleaned, each filling up and ticking off. */
const Steps: React.FC<{ run: Run }> = ({ run }) => {
  const max = Math.max(1, ...run.items.map((i) => i.sizeMb));
  return (
  <Section title={run.result ? '清理结果' : '正在清理'} wide>
    {run.items.map((i) => {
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
          sub={st === 'done' && !!step?.skipped && `${step.skipped.toLocaleString()} 个文件未删除`}
          bar={nothing ? 0 : freed / max}
          value={st === 'waiting' ? <small>{size(i)}</small> : nothing ? <small>未清理</small> : st === 'done' && step?.files === 0 ? <small>没有文件</small> : figure(freed)}
        />
      );
    })}
  </Section>
  );
};

/** The most parts the bar can hold with a readable label each; smaller ones are drawn together. */
const PARTS = 6;

/** Biggest first; whatever does not fit is one last part. */
function parts(items: { id: string; name: string; mb: number; kind: Slice['kind'] }[], room: number): Slice[] {
  const list = items.filter((i) => i.mb >= 1).sort((a, b) => b.mb - a.mb);
  // Every part is wide enough for its label, so tiny ones side by side would all look alike and far too big.
  const all = list.reduce((a, i) => a + i.mb, 0);
  const big = list.filter((i) => i.mb >= all * 0.05).length;
  const keep = list.length - big > 1 ? big : list.length;
  const cutAt = Math.min(keep, list.length > room ? room - 1 : room);
  const rest = list.slice(cutAt);
  return [
    ...list.slice(0, cutAt).map((i) => ({ key: i.id, name: i.name, mb: i.mb, kind: i.kind })),
    ...(rest.length > 0 ? [{ key: `rest-${rest[0].kind}`, name: `其他 ${rest.length} 项`, mb: total(rest.map((r) => ({ sizeMb: r.mb }))), kind: rest[0].kind }] : [])
  ];
}

/** On this page the bar in the header is what can be cleaned: what goes is in the quiet accent (a whole bar of the loud one drowns the button), what stays or may stay is plain. */
export const JunkStrip: React.FC = () => {
  const s = useSyncExternalStore(subscribe, () => state);
  const facts = useQuickFacts();
  const { run, report } = s;
  const part = (i: JunkItem, kind: Slice['kind']) => ({ id: i.id, name: i.name, mb: i.sizeMb, kind });
  let slices: Slice[];
  let title = '可清理项目';
  // Nothing big enough to draw is not the same as nothing to clean.
  const tiny = (items: JunkItem[], none: string) => (items.some((i) => i.unknown) ? '大小未知' : items.some((i) => i.fileCount > 0) ? '< 1 MB' : none);
  let nothing = '';
  if (run) {
    const step = (i: JunkItem) => run.steps.find((x) => x.id === i.id);
    const freed = run.items.flatMap((i) => {
      const x = step(i);
      return x && (run.result || x.state === 'done') ? [{ ...part(i, 'free'), mb: x.freedMb }] : [];
    });
    title = run.result ? '已清理' : '正在清理';
    nothing = !run.result ? '正在清理' : run.result.deletedFiles > 0 ? '< 1 MB' : '未释放空间';
    const waiting = run.result ? [] : run.items.filter((i) => step(i)?.state !== 'done').map((i) => part(i, 'save'));
    slices = run.result ? parts(freed, PARTS) : [...parts(freed, 3), ...parts(waiting, 3)];
  } else if (s.scanning || !report) {
    nothing = s.scanning || !s.error ? '正在扫描' : '统计失败';
    slices = parts((s.live ?? []).map((i) => part(i, 'save')), PARTS);
  } else {
    const items = report.items.filter(shown);
    nothing = tiny(items, '没有可清理的内容');
    const stays = items.filter((i) => !s.picked.has(i.id));
    const goes = items.filter((i) => s.picked.has(i.id));
    const held = goes.filter((i) => i.stuck);
    const rest = (x: Slice) => Number(x.key.startsWith('rest-'));
    slices = [
      // What stayed behind last time is drawn as plain use: it is ticked, but may stay again.
      ...[...parts(goes.filter((i) => !i.stuck).map((i) => part(i, 'save')), PARTS - 2), ...parts(held.map((i) => part(i, 'prog')), 1).map((x) => ({ ...x, key: 'held', name: '可能被占用' }))].sort((a, b) => rest(a) - rest(b) || b.mb - a.mb),
      ...parts(stays.map((i) => part(i, 'other')), 1).map((x) => ({ ...x, name: stays.length === 1 ? x.name : '未选择' }))
    ];
  }
  if (slices.length === 0) slices = [{ key: 'none', name: nothing, mb: 1, kind: 'free', bare: true }];
  return <Strip title={title} warn={facts?.cLow} note={facts && facts.cTotalGb > 0 ? `C 盘剩余 ${Math.round(facts.cFreeGb)} GB，共 ${Math.round(facts.cTotalGb)} GB` : ''} slices={slices} />;
};

/** With nothing to clean, what was looked through is the only thing left to tell. */
const Looked: React.FC<{ items: JunkItem[] }> = ({ items }) => {
  const room = useRoom();
  if (room < 2 || items.length < 2) return null;
  const rest = items.length - room;
  return (
    <Section title="已扫描的项目" note={`${items.length} 项，均没有可清理的内容`} after={rest > 0 && <p className="foot">另有 {rest} 项。</p>}>
      {items.slice(0, room).map((i) => (
        <Row key={i.id} name={i.name} value={<small>无</small>} />
      ))}
    </Section>
  );
};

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
  // In use last time, but perhaps not now: it counts towards the most that can be freed, and is named as doubtful.
  const doubtful = picked.filter((i) => i.stuck && i.sizeMb >= 1);
  const pickedMb = total(picked);
  const doubt = doubtful.length === 0 ? '' : doubtful.length === picked.length ? '上次清理时被占用，本次可能仍无法清理。' : `其中 ${fmtMb(total(doubtful))} 上次清理时被占用，本次可能仍无法清理。`;
  const on = picked.length;
  // Counted before anything is deleted, so files that turn out to be in use make it less;
  // a folder too large to finish counting can make it more.
  const upTo = picked.some((i) => i.partial) ? '预计' : '最多';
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
    title = figureMb >= 1 ? `已发现 ${fmtMb(figureMb)}` : '正在扫描…';
    sub = live.length ? `已扫描 ${checked} / ${live.length} 类。仅读取，不删除文件。` : '仅读取，不删除文件。';
  } else if (phase === 'cleaning' && run) {
    title = figureMb >= 1 ? `正在清理，已释放 ${fmtMb(figureMb)}` : '正在清理…';
    const now = run.items.find((i) => i.id === steps.find((x) => x.state === 'running')?.id);
    sub = `${now ? `当前：${now.name}，` : ''}已完成 ${cleaned} / ${run.items.length} 项。`;
  } else if (result) {
    title = result.deletedFiles === 0 ? '未删除任何文件' : result.freedMb < 1 ? '清理完成' : `已释放 ${fmtMb(figureMb)}`;
    sub = [
      result.deletedFiles > 0 ? `已删除 ${result.deletedFiles.toLocaleString()} 个文件。` : '',
      result.skippedFiles > 0 ? `${result.skippedFiles.toLocaleString()} 个文件被占用或无访问权限，未删除。` : '',
      result.failed.length > 0 ? `${result.failed.join('、')}清理失败。` : ''
    ].join('');
  } else if (phase === 'ready' && report) {
    title = picked.length > 0 ? (pickedMb >= 1 ? `${upTo}可释放 ${fmtMb(pickedMb)}` : `已选择 ${picked.length} 项`) : items.length === 0 ? '没有可清理的内容' : '未选择清理项目';
    // Only a last time that freed something is worth a mention.
    const log = report.log && report.log.lastFreedMb > 0 ? report.log : null;
    sub = s.error || doubt || (log ? `上次清理：${day(log.lastAt)}，释放 ${fmtMb(log.lastFreedMb)}。` : '');
  } else title = '统计失败';

  const max = Math.max(1, ...items.map((i) => i.sizeMb));

  return (
    <>
      <Head
        title={title}
        sub={sub}
        busy={phase === 'scanning' ? (live.length ? checked / live.length : 0) : phase === 'cleaning' ? cleanedShare : undefined}
        // Figures change several times a second while work goes on; only where it ends up is announced.
        status={phase === 'ready' || phase === 'done' || phase === 'failed'}
        actions={
          phase === 'ready' ? (
            <>
              {items.length > 0 && (
                <button className="btn pri big" onClick={() => setAsking(true)} disabled={on === 0}>
                  <Trash2 />
                  {on > 0 ? `清理已选 ${on} 项` : '请先选择项目'}
                </button>
              )}
              <button className="btn big" onClick={() => scan()}>
                <RefreshCw />
                重新扫描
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
              重新扫描
            </button>
          ) : undefined
        }
      />

      {phase === 'scanning' && live.length > 0 && <Scanning items={live} />}
      {run && <Steps run={run} />}

      {phase === 'failed' && <SpaceAnalysis />}
      {phase === 'ready' && report && (
        <>
            {items.length > 0 && (
              <Section
                title="可清理的项目"
                note={on === items.length ? `${on} 项，已全选` : `${items.length} 项，已选 ${on} 项`}
                wide
                tick={<Tick state={on === 0 ? false : on === items.length ? true : 'mixed'} label="全选" onClick={() => flip(items.map((i) => i.id), on !== items.length)} />}
              >
                {items.map((i) => (
                  <Row
                    key={i.id}
                    name={i.name}
                    off={!s.picked.has(i.id)}
                    tick={<Tick state={s.picked.has(i.id)} label={`清理 ${i.name}`} onClick={() => flip([i.id], !s.picked.has(i.id))} />}
                    sub={i.openApp ? `${i.openApp} 正在运行，退出后可清理更多` : i.stuck ? '上次清理时被占用，未清理' : i.consequence.replace(/。$/, '')}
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
            )}
            {report.installers.length > 0 && (
              <Section
                title="下载文件夹中的安装包"
                note="个人文件，iSweep 不会删除"
                after={report.installers.length > 8 && <p className="foot">另有 {report.installers.length - 8} 个较小的文件未列出。</p>}
              >
                {report.installers.slice(0, 8).map((f) => (
                  <Row
                    key={f.path}
                    name={f.name}
                    label={f.path}
                    sub={`${fmtMb(f.sizeMb)}，下载已超过 7 天`}
                    control={
                      <button className="btn" onClick={() => window.iguard.showInFolder(f.path)} aria-label={`打开 ${f.name} 的位置`}>
                        打开位置
                      </button>
                    }
                  />
                ))}
              </Section>
            )}
            <SpaceAnalysis />
            {items.length === 0 && <Looked items={report.items} />}
        </>
      )}

      {asking && (
        <Dialog label="确认清理" onClose={() => setAsking(false)} alert width={460}>
          <h2>{pickedMb >= 1 ? `清理 ${on} 项，${upTo}释放 ${fmtMb(pickedMb)}？` : `清理 ${on} 项？`}</h2>
          <ul className="dl">
            {picked.map((i) => (
              <li key={i.id}>
                <span>{i.name}</span>
                <b className="num">{size(i)}</b>
              </li>
            ))}
          </ul>
          {doubt && <p>{doubt}</p>}
          <p>
            删除后无法恢复。
            {picked.some((i) => i.group === 'cache') && '缓存清理后，下次使用时将重新下载或生成。'}
            {picked.some((i) => i.group === 'recycle') && '回收站中的文件将被永久删除。'}
          </p>
          {openApps.length > 0 && <p className="warnt">{openApps.join('、')} 正在运行，退出后可清理更多。</p>}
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
