import React from 'react';
import { Check, LoaderCircle, Trash2 } from 'lucide-react';
import type { ActionItem, CacheItem, SystemScanReport } from '../../electron/engine/types';
import { cacheToAction } from '../lib/actions';
import { SpaceAnalysis } from '../components/SpaceAnalysis';
import { Banner, Bar, QueueButton, SegBar, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onDailyClean: () => void;
  cleaning: boolean;
}

export const TempCachePage: React.FC<Props> = ({ report, selectedActions, onToggleAction, onDailyClean, cleaning }) => {
  if (!report) return null;

  const safe = report.caches.filter((c) => c.tier === 'safe');
  const kept = report.caches.filter((c) => c.tier === 'protected');
  const total = (list: CacheItem[]) => list.reduce((a, c) => a + c.sizeMb, 0);
  // What one-click clean can remove without asking for permission; the same figure as the toolbox.
  const noUac = total(safe.filter((c) => !c.requiresAdmin));
  const uac = total(safe) - noUac;
  const none = noUac < 1;
  const max = Math.max(1, ...report.caches.map((c) => c.sizeMb));
  const tone = (n: number) => `k${1 + (n % 3)}`;

  const isEmpty = (c: CacheItem) => c.sizeMb < 0.1 && c.fileCount === 0;
  // Empty folders are counted in one line instead of taking a row each.
  const rows = (list: CacheItem[]) => (
    <>
    <ul className="list">
      {list.filter((c) => !isEmpty(c)).map((c) => {
        const action = cacheToAction(c);
        const queued = selectedActions.has(action.id);
        return (
          <li key={c.id} className="stack">
            <div className="row between">
              <h3>{c.name}</h3>
              <b className="num">{fmtMb(c.sizeMb)}</b>
            </div>
            <div className="my-1.5">
              <Bar value={c.sizeMb} max={max} hi={c.tier === 'safe'} />
            </div>
            <div className="row wrap">
              <div className="grow min-w-[170px]">
                <p className="sm">{c.description}</p>
                <p className={`sm ${c.tier === 'protected' ? 'warnt' : 'mut'}`}>
                  {c.tier === 'protected' ? '代价：' : ''}
                  {c.riskNote}
                </p>
                <p className="sm mut">
                  {c.fileCount.toLocaleString()} 个文件{c.requiresAdmin ? '，需管理员确认' : ''}
                </p>
              </div>
              <QueueButton
                queued={queued}
                idle="加入清理"
                undo="取消清理"
                label={`${queued ? '取消清理' : '加入待清理'} ${c.name}`}
                onClick={() => onToggleAction(action)}
              />
            </div>
          </li>
        );
      })}
    </ul>
    {list.some(isEmpty) && <p className="sm mut">另外 {list.filter(isEmpty).length} 处已经是空的。</p>}
    </>
  );

  return (
    <div className="col">
      <Banner
        title={none ? '能放心删的已经清干净了' : `可放心清理 ${fmtMb(noUac)}`}
        sub={`另有 ${fmtMb(total(kept))} 缓存能让软件更快，建议留着。${uac >= 0.05 ? `还有 ${fmtMb(uac)} 需要管理员确认，要单独加入清理。` : ''}`}
        actions={
          <button className="btn pri big" onClick={onDailyClean} disabled={cleaning || none}>
            {cleaning ? <LoaderCircle className="spin" /> : none ? <Check /> : <Trash2 />}
            {cleaning ? '清理中…' : none ? '已经清干净' : '一键清理'}
          </button>
        }
      >
        <div className="wide">
          <SegBar
            label="缓存文件构成"
            parts={report.caches.map((c) => ({ key: c.id, value: c.sizeMb, tone: c.tier === 'safe' ? 'khi' : tone(0), title: `${c.name} ${fmtMb(c.sizeMb)}` }))}
          />
          <div className="legend">
            <span>
              <i className="key khi" />
              可以放心删
            </span>
            {total(kept) >= 1 && (
              <span>
                <i className={`key ${tone(0)}`} />
                建议留着
              </span>
            )}
          </div>
          <p className="sm mut">C 盘还剩 {Math.round(report.hardware.cFreeGb)} GB。“一键清理”点了就删过期的临时文件和崩溃记录，删掉的文件不能找回。</p>
        </div>
      </Banner>
      <div className="tg halves even">
        <section className="tile">
          <h2>可以放心删</h2>
          {rows(safe)}
        </section>
        <section className="tile">
          <div>
            <h2>建议保留</h2>
            <p className="sm mut">清掉后软件会变慢，除非 C 盘快满了。</p>
          </div>
          {rows(kept)}
        </section>
      </div>
      <SpaceAnalysis />
    </div>
  );
};
