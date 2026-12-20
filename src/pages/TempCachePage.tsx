import React from 'react';
import type { ActionItem, CacheItem, SystemScanReport } from '../../electron/engine/types';

interface Props {
  report: SystemScanReport | null;
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
}

export const TempCachePage: React.FC<Props> = ({ report, selectedActions, onToggleAction }) => {
  if (!report) return null;

  const safeCaches = report.caches.filter((c) => c.tier === 'safe');
  const protectedCaches = report.caches.filter((c) => c.tier === 'protected');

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
        className={`px-4 py-3.5 flex items-start justify-between gap-4 transition ${
          checked ? 'bg-[#38bdf8]/[0.07]' : 'hover:bg-white/[0.025]'
        } ${empty ? 'opacity-50' : 'cursor-pointer'}`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <input
            type="checkbox"
            checked={checked}
            disabled={empty}
            onChange={() => onToggleAction(action)}
            className="mt-1 accent-[#38bdf8] cursor-pointer disabled:cursor-not-allowed"
          />
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-white">{c.name}</span>
              {c.requiresAdmin && (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] bg-[#fbbf24]/15 text-[#fbbf24]">
                  需 UAC
                </span>
              )}
            </div>
            <p className="text-xs text-[#94a3b8]">{c.description}</p>
            <p className={`text-xs ${c.tier === 'protected' ? 'text-[#fbbf24]/90' : 'text-[#34d399]/90'}`}>
              {c.tier === 'protected' ? '代价提示：' : ''}
              {c.riskNote}
            </p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-sm font-mono font-semibold text-white tabular-nums">
            {c.sizeMb >= 1024 ? `${(c.sizeMb / 1024).toFixed(2)} GB` : `${c.sizeMb.toFixed(1)} MB`}
          </div>
          <div className="text-[11px] font-mono text-[#64748b]">{c.fileCount.toLocaleString()} 文件</div>
        </div>
      </label>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white">临时文件与分层缓存</h2>
          <p className="text-xs text-[#94a3b8]">
            C 盘剩余 {report.hardware.cFreeGb} GB，空间充裕时推荐只清上方安全区、保留下方加速缓存
          </p>
        </div>
        <span className="px-3 py-1 rounded-full mica-panel text-xs font-mono text-[#38bdf8]">
          C: {report.hardware.cFreeGb} GB 空闲
        </span>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#34d399] px-1">安全即清区（零副作用）</div>
        <div className="mica-panel rounded-2xl divide-y divide-white/[0.08] overflow-hidden">
          {safeCaches.map(renderRow)}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#fbbf24] px-1">有效缓存保护区（默认不勾 · 避免重复下载与编译卡顿）</div>
        <div className="mica-panel rounded-2xl divide-y divide-white/[0.08] overflow-hidden">
          {protectedCaches.map(renderRow)}
        </div>
      </div>
    </div>
  );
};
