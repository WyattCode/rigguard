import React from 'react';
import type { ActionItem, CacheItem, SystemScanReport } from '../../electron/engine/types';
import { PageHead, SectionTitle, Mark, checkbox } from '../components/ui';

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

  const renderRow = (c: CacheItem) => {
    const action = makeCacheAction(c);
    const checked = selectedActions.has(action.id);
    const empty = c.sizeMb < 0.1 && c.fileCount === 0;
    return (
      <label
        key={c.id}
        className={`border-t border-rule py-4 flex items-start justify-between gap-5 transition ${
          checked ? 'bg-raised' : 'hover:bg-raised'
        } ${empty ? 'opacity-50' : 'cursor-pointer'}`}
      >
        <div className="flex items-start gap-4 min-w-0">
          <input
            type="checkbox"
            checked={checked}
            disabled={empty}
            onChange={() => onToggleAction(action)}
            className={`${checkbox} mt-0.5 ml-1`}
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-base font-bold">{c.name}</span>
              {c.requiresAdmin && <Mark kind="info">需 UAC</Mark>}
            </div>
            <p className="text-[13px] text-dim">{c.description}</p>
            <p className={`text-[13px] ${c.tier === 'protected' ? 'text-ember' : 'text-lime'}`}>
              {c.tier === 'protected' ? '代价：' : ''}
              {c.riskNote}
            </p>
          </div>
        </div>
        <div className="text-right shrink-0 pr-1">
          <div className="font-mono text-xl font-bold tabular-nums">{fmtSize(c.sizeMb)}</div>
          <div className="font-mono text-[11.5px] text-dim">{c.fileCount.toLocaleString()} 文件</div>
        </div>
      </label>
    );
  };

  return (
    <div className="space-y-8">
      <PageHead
        index="02"
        kicker="临时与缓存"
        title="只清能清的"
        desc={`C 盘剩余 ${report.hardware.cFreeGb} GB。空间充裕时只清上方安全区，保留下方加速缓存。`}
        right={
          <div className="text-right">
            <div className="font-mono text-4xl font-bold text-lime tabular-nums leading-none">{fmtSize(safeTotal)}</div>
            <div className="font-mono text-xs text-dim mt-1">可安全清理</div>
          </div>
        }
      />

      <section>
        <SectionTitle tone="lime" aside={fmtSize(safeTotal)}>
          安全即清区 · 零副作用
        </SectionTitle>
        <div className="border-b border-rule">{safeCaches.map(renderRow)}</div>
      </section>

      <section>
        <SectionTitle tone="ember" aside={fmtSize(protectedTotal)}>
          有效缓存保护区 · 默认不勾，避免重复下载与编译卡顿
        </SectionTitle>
        <div className="border-b border-rule">{protectedCaches.map(renderRow)}</div>
      </section>
    </div>
  );
};
