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
                {c.tier === 'protected' && <p className="sm warnt">{c.riskNote}</p>}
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
        title={none ? '没有可清理的文件' : `可清理 ${fmtMb(noUac)}`}
        sub={`建议保留的缓存 ${fmtMb(total(kept))}。${uac >= 0.05 ? `另有 ${fmtMb(uac)} 需要管理员确认。` : ''}`}
        actions={
          <button className="btn pri big" onClick={onDailyClean} disabled={cleaning || none}>
            {cleaning ? <LoaderCircle className="spin" /> : none ? <Check /> : <Trash2 />}
            {cleaning ? '清理中…' : none ? '已经清干净' : '立即清理'}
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
              可清理
            </span>
            {total(kept) >= 1 && (
              <span>
                <i className={`key ${tone(0)}`} />
                建议保留
              </span>
            )}
          </div>
          <p className="sm mut">C 盘还剩 {Math.round(report.hardware.cFreeGb)} GB。“立即清理”删除过期临时文件和崩溃记录，删掉后不能找回。</p>
        </div>
      </Banner>
      <div className="tg halves even">
        <section className="tile">
          <h2>可清理</h2>
          {rows(safe)}
        </section>
        <section className="tile">
          <h2>建议保留</h2>
          {rows(kept)}
        </section>
      </div>
      <SpaceAnalysis />
    </div>
  );
};
