import React, { useEffect, useSyncExternalStore } from 'react';
import { LoaderCircle, RefreshCw, Trash2 } from 'lucide-react';
import type { JunkGroup, JunkItem, JunkReport, JunkResult } from '../../electron/engine/types';
import { SpaceAnalysis } from '../components/SpaceAnalysis';
import { Banner, Dialog, Tick, fmtMb } from '../components/ui';

interface State {
  report: JunkReport | null;
  picked: Set<string>;
  scanning: boolean;
  /** The rule being cleaned, 'admin' while Windows asks, 'approved' after a yes. */
  cleaning: string | null;
  result: JunkResult | null;
  error: string;
}

// Kept outside the component: leaving the page must not lose a measurement or a clean in progress.
let state: State = { report: null, picked: new Set(), scanning: false, cleaning: null, result: null, error: '' };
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

/** Something with nothing to delete has no row. Unknown sizes stay: Windows hides them until permission is given. */
const shown = (i: JunkItem) => i.fileCount > 0 || i.unknown;

/** Something was deleted while a measurement was running, so it has to be taken again. */
let again = false;

async function scan(keepResult = false) {
  if (state.scanning) return;
  set({ scanning: true, error: '', ...(keepResult ? {} : { result: null }) });
  try {
    const report = await window.iguard.junkScan();
    set({ report, picked: new Set(report.items.filter((i) => i.defaultSelected && shown(i)).map((i) => i.id)) });
  } catch (e) {
    set({ error: `统计失败：${message(e)}` });
  } finally {
    set({ scanning: false });
    if (again) {
      again = false;
      void scan(true);
    }
  }
}

async function clean(ids: string[], onCleaned: () => void) {
  if (state.cleaning !== null || ids.length === 0) return;
  set({ cleaning: ids[0], result: null, error: '' });
  const off = window.iguard.onJunkProgress((id) => set({ cleaning: id }));
  try {
    set({ result: await window.iguard.junkClean(ids) });
    onCleaned();
  } catch (e) {
    set({ error: `清理失败：${message(e)}` });
  } finally {
    off();
    set({ cleaning: null });
    void scan(true);
  }
}

/** Something was cleaned from elsewhere, so the figures here are out of date. */
export function junkChanged() {
  if (state.scanning) again = true;
  else if (listeners.size > 0) void scan();
  else set({ report: null, result: null });
}

const GROUPS: { group: JunkGroup; title: string }[] = [
  { group: 'leftover', title: '残留文件' },
  { group: 'cache', title: '缓存' },
  { group: 'recycle', title: '回收站' }
];

const total = (items: JunkItem[]) => items.reduce((a, i) => a + i.sizeMb, 0);
const size = (i: JunkItem) => (i.unknown ? '大小未知' : `${i.partial ? '至少 ' : ''}${fmtMb(i.sizeMb)}`);
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

function outcome(r: JunkResult): { title: string; sub: string } {
  const notes = [
    r.deletedFiles > 0 ? `删除了 ${r.deletedFiles.toLocaleString()} 个文件。` : '',
    r.skippedFiles > 0 ? `${r.skippedFiles.toLocaleString()} 个正在使用或没有权限，留下了。` : '',
    r.adminCancelled ? '没有得到管理员确认，需要权限的项目没有清理。' : '',
    r.failed.length > 0 ? `${r.failed.join('、')}没有清掉。` : ''
  ];
  return { title: r.deletedFiles > 0 ? `释放了 ${fmtMb(r.freedMb)}` : '没有删掉任何文件', sub: notes.join('') };
}

export const JunkPage: React.FC<{ onCleaned: () => void }> = ({ onCleaned }) => {
  const s = useSyncExternalStore(subscribe, () => state);
  const [asking, setAsking] = React.useState(false);

  useEffect(() => {
    if (!state.report) void scan();
  }, []);

  const items = (s.report?.items ?? []).filter(shown);
  const picked = items.filter((i) => s.picked.has(i.id));
  const pickedMb = total(picked);
  const cleaning = s.cleaning !== null;
  const busy = cleaning || s.scanning;

  const toggle = (id: string) => {
    const next = new Set(state.picked);
    if (!next.delete(id)) next.add(id);
    set({ picked: next });
  };

  const current = items.find((i) => i.id === s.cleaning);
  // Nothing is ticked for you when there is nothing of the safe kind to tick.
  const clear = !items.some((i) => i.defaultSelected);
  const cacheMb = total(items.filter((i) => i.group === 'cache'));
  const done = s.result ? outcome(s.result) : null;
  const head = cleaning
    ? {
        title: '正在清理…',
        sub: s.cleaning === 'admin' ? '请在 Windows 弹窗里点“是”。' : s.cleaning === 'approved' ? '正在清理需要管理员权限的项目。' : current ? `正在清理${current.name}。` : ''
      }
    : done
      ? done
      : !s.report
        ? { title: s.error ? '没能统计' : '正在统计…', sub: s.error || '只读取，不删除，大约 10 秒。' }
        : {
            title: picked.length > 0 ? (pickedMb >= 0.1 ? `可释放 ${fmtMb(pickedMb)}` : `勾选了 ${picked.length} 项`) : clear ? '残留文件已经清干净' : '还没有勾选项目',
            sub: [
              s.error,
              picked.length === 0 && cacheMb >= 1 ? `缓存有 ${fmtMb(cacheMb)}，可以按需勾选。` : '',
              s.report.cFreeGb === null ? '' : `C 盘剩余 ${s.report.cFreeGb} GB。`,
              s.report.log ? `上次清理 ${day(s.report.log.lastAt)}，释放 ${fmtMb(s.report.log.lastFreedMb)}。` : ''
            ].join('')
          };

  return (
    <div className="col">
      <Banner
        title={head.title}
        sub={head.sub}
        status
        actions={
          <>
            <button className="btn big" onClick={() => scan()} disabled={busy}>
              {s.scanning ? <LoaderCircle className="spin" /> : <RefreshCw />}
              {s.scanning ? '统计中…' : '重新统计'}
            </button>
            <button className="btn pri big" onClick={() => setAsking(true)} disabled={busy || picked.length === 0}>
              {cleaning ? <LoaderCircle className="spin" /> : <Trash2 />}
              {cleaning ? '清理中…' : '清理勾选项'}
            </button>
          </>
        }
      />

      {s.report &&
        GROUPS.map(({ group, title }) => {
          const rows = items.filter((i) => i.group === group);
          if (group !== 'leftover') rows.sort((a, b) => b.sizeMb - a.sizeMb);
          if (rows.length === 0 && group === 'recycle') return null;
          return (
            <section className="tile" key={group}>
              <div className="row between">
                <h2>{title}</h2>
                {rows.length > 0 && <b className="num">{fmtMb(total(rows))}</b>}
              </div>
              {rows.length === 0 ? (
                <p className="sm mut">没有可清理的内容。</p>
              ) : (
                <ul className="list">
                  {rows.map((i) => (
                    <li key={i.id}>
                      <Tick state={s.picked.has(i.id)} label={`清理 ${i.name}`} onClick={() => toggle(i.id)} disabled={busy} />
                      <div className="grow">
                        <div className="row wrap">
                          <h3>{i.name}</h3>
                          {i.requiresAdmin && <span className="tag">需管理员</span>}
                        </div>
                        <p className="sm mut">
                          {i.description}
                          {i.consequence}
                        </p>
                      </div>
                      <b className={`num${i.unknown ? ' mut' : ''}`}>{size(i)}</b>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}

      {s.report && s.report.installers.length > 0 && (
        <section className="tile">
          <div className="row between">
            <h2>下载里的安装包（{s.report.installers.length}）</h2>
            <b className="num">{fmtMb(s.report.installers.reduce((a, f) => a + f.sizeMb, 0))}</b>
          </div>
          <p className="sm mut">超过 7 天的。这些是你的文件，iGuard 不删除。</p>
          <ul className="list">
            {s.report.installers.slice(0, 8).map((f) => (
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
          {s.report.installers.length > 8 && <p className="sm mut">另外 {s.report.installers.length - 8} 个较小的没有列出。</p>}
        </section>
      )}

      <SpaceAnalysis />

      {asking && (
        <Dialog label="清理这些内容？" onClose={() => setAsking(false)} alert width={460}>
          <h2>清理这些内容？</h2>
          <ul className="list body">
            {picked.map((i) => (
              <li key={i.id}>
                <span className="grow">{i.name}</span>
                <span className="num">{size(i)}</span>
              </li>
            ))}
          </ul>
          <p>
            删掉的文件不能找回。
            {picked.some((i) => i.group === 'recycle') && '回收站里的文件会永久删除。'}
            {picked.some((i) => i.requiresAdmin) && '会弹出一次 Windows 管理员确认。'}
          </p>
          <div className="acts">
            <button data-safe className="btn" onClick={() => setAsking(false)}>
              取消
            </button>
            <button
              className="btn pri"
              onClick={() => {
                setAsking(false);
                void clean(
                  picked.map((i) => i.id),
                  onCleaned
                );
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
