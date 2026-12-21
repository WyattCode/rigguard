import React from 'react';
import type { ActionItem, CacheItem, SystemScanReport } from '../../electron/engine/types';
import { PageHead, SectionTitle, Mark, checkbox, panel } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

const fmtSize = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`);

export const TempCachePage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;

  const safeCaches = report.caches.filter((c) => c.tier === 'safe');
  const protectedCaches = report.caches.filter((c) => c.tier === 'protected');
  const safeTotal = safeCaches.reduce((a, c) => a + c.sizeMb, 0);
  // Same definition as the overview and the nav badge: what one-click clean can remove without UAC.
  const safeNoUac = safeCaches.filter((c) => !c.requiresAdmin).reduce((a, c) => a + c.sizeMb, 0);
  const safeUac = safeTotal - safeNoUac;
  const protectedTotal = protectedCaches.reduce((a, c) => a + c.sizeMb, 0);

  const makeCacheAction = (c: CacheItem): ActionItem => ({
    id: `cache_${c.id}`,
    kind: 'clean_cache',
    title: `清理 ${c.name} (${c.sizeMb} MB)`,
    impactNote: c.riskNote,
    rollbackNote: '文件清理不可撤销（不影响软件本体与账号登录态）',
    requiresAdmin: c.requiresAdmin,
    payload: { cacheId: c.id }
  });

  const renderRow = (c: CacheItem, idx: number) => {
    const action = makeCacheAction(c);
    const checked = selectedActions.has(action.id);
    const empty = c.sizeMb < 0.1 && c.fileCount === 0;
    return (
      <label
        key={c.id}
        className={`px-[18px] py-3.5 flex items-start justify-between gap-5 transition ${idx > 0 ? 'border-t border-line' : ''} ${
          checked ? 'bg-hover' : 'hover:bg-hover'
        } ${empty ? 'opacity-50' : 'cursor-pointer'}`}
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <input
            type="checkbox"
            checked={checked}
            disabled={empty}
            onChange={() => onToggleAction(action)}
            aria-label={`选择：清理 ${c.name}`}
            className={`${checkbox} mt-0.5`}
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">{c.name}</span>
              {c.requiresAdmin && <Mark kind="info">需 UAC</Mark>}
            </div>
            <p className="text-[13px] text-mute">{c.description}</p>
            <p className={`text-[13px] ${c.tier === 'protected' ? 'text-warn' : 'text-ok'}`}>
              {c.tier === 'protected' ? '代价：' : ''}
              {c.riskNote}
            </p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-lg font-semibold tabular-nums">{fmtSize(c.sizeMb)}</div>
          <div className="text-xs text-mute tabular-nums">{c.fileCount.toLocaleString()} 文件</div>
        </div>
      </label>
    );
  };

  return (
    <div className="space-y-6 pb-2">
      <PageHead
        compact
        title="临时与缓存"
        desc={`C 盘剩余 ${report.hardware.cFreeGb} GB。空间充裕时只清安全区，保留下方加速缓存。`}
        right={
          <div className="text-right">
            <div className="text-[28px] leading-none font-semibold tabular-nums">{fmtSize(safeNoUac)}</div>
            <div className="text-xs text-mute mt-1">
              可安全清理（无需 UAC）
              {safeUac >= 0.05 && <span className="block">另有 {fmtSize(safeUac)} 需 UAC</span>}
            </div>
          </div>
        }
      />

      <section>
        <SectionTitle aside={fmtSize(safeTotal)}>安全即清区 · 零副作用</SectionTitle>
        <div className={`${panel} overflow-hidden`}>{safeCaches.map(renderRow)}</div>
      </section>

      <section>
        <SectionTitle aside={fmtSize(protectedTotal)}>有效缓存保护区 · 默认不勾，避免重复下载与编译卡顿</SectionTitle>
        <div className={`${panel} overflow-hidden`}>{protectedCaches.map(renderRow)}</div>
      </section>
    </div>
  );
};
