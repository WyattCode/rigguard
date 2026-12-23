import React from 'react';
import { ChevronRight, Power, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { SystemScanReport } from '../../electron/engine/types';
import { PAGE_LABEL, PAGE_PURPOSE, type PageId } from '../lib/labels';
import { PageHead, panel } from '../components/ui';
import { fmtMb } from '../components/ProcessRanking';

interface Props {
  report: SystemScanReport | null;
  onOpen: (page: PageId) => void;
}

/** Everything the app can do one thing at a time, for people who want to pick for themselves. */
export const ToolboxPage: React.FC<Props> = ({ report, onOpen }) => {
  const tools: { id: PageId; icon: React.ReactNode; figure: string }[] = [
    {
      id: 'services',
      icon: <ShieldCheck className="w-6 h-6" />,
      figure: report ? (report.anomalies.length > 0 ? `${report.anomalies.length} 项需要处理` : '没有异常') : ''
    },
    { id: 'startup', icon: <Power className="w-6 h-6" />, figure: report ? `${report.startup.filter((i) => i.enabled).length} 项开着（含系统服务）` : '' },
    {
      id: 'temp',
      icon: <Trash2 className="w-6 h-6" />,
      figure: report ? `可清 ${fmtMb(report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((a, c) => a + c.sizeMb, 0))}` : ''
    },
    {
      id: 'tuning',
      icon: <SlidersHorizontal className="w-6 h-6" />,
      figure: report ? `${report.tunings.filter((t) => t.isOptimized).length} / ${report.tunings.length} 项已调好` : ''
    }
  ];
  const hw = report?.hardware;
  return (
    <div className="flex-1 flex flex-col pt-6 pb-2">
      <PageHead title={PAGE_LABEL.toolbox} desc="首页会替你挑出该处理的。想自己动手时，从这里进。" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {tools.map((t) => (
          <button
            key={t.id}
            onClick={() => onOpen(t.id)}
            className={`${panel} px-6 py-5 text-left flex flex-col cursor-pointer transition hover:bg-hover`}
          >
            <span className="w-full flex items-center justify-between text-accent">
              {t.icon}
              <ChevronRight className="w-4 h-4 text-mute" aria-hidden="true" />
            </span>
            <span className="mt-3 text-base font-semibold">{PAGE_LABEL[t.id]}</span>
            <span className="mt-1 text-[13px] text-mute flex-1">{PAGE_PURPOSE[t.id]}</span>
            <span className="mt-3 text-[13px] font-semibold tabular-nums h-5">{t.figure}</span>
          </button>
        ))}
      </div>
      {hw && (
        <p className="mt-5 text-xs text-mute">
          {hw.cpuName} · {hw.gpuName}
        </p>
      )}
    </div>
  );
};
