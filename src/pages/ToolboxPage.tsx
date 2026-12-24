import React from 'react';
import { ArrowRight, Monitor, Power, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { SystemScanReport } from '../../electron/engine/types';
import { bootPrograms } from '../lib/diagnose';
import { PAGE_LABEL, type PageId } from '../lib/labels';
import { Lane, SegBar, Strip, fmtMb } from '../components/ui';

interface Props {
  report: SystemScanReport | null;
  onOpen: (page: PageId) => void;
}

/** Everything the app can do one thing at a time, for people who want to pick for themselves. */
export const ToolboxPage: React.FC<Props> = ({ report, onOpen }) => {
  const tool = (id: PageId, icon: React.ReactNode, stat: React.ReactNode, note: string, viz?: React.ReactNode) => (
    <button className="tile tool" onClick={() => onOpen(id)}>
      <span className="top">
        {icon}
        {PAGE_LABEL[id]}
        <em>
          打开
          <ArrowRight />
        </em>
      </span>
      <span>
        <span className="num stat">{report ? stat : '正在读取…'}</span>
        <span className="sm mut">{report ? note : '只读取，不改动'}</span>
      </span>
      {viz && <span className="viz">{viz}</span>}
    </button>
  );

  const top = [...(report?.processes ?? [])].sort((a, b) => b.memMb - a.memMb).slice(0, 3);
  const boot = report ? bootPrograms(report) : [];
  const bootMb = boot.reduce((a, p) => a + p.mb, 0);
  const caches = report?.caches ?? [];
  const safeMb = caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((a, c) => a + c.sizeMb, 0);
  const tunings = report?.tunings ?? [];
  const tuned = tunings.filter((t) => t.isOptimized).length;
  const odd = report?.anomalies.length ?? 0;
  const hw = report?.hardware;

  return (
    <div className="tg tools">
      {tool(
        'services',
        <ShieldCheck />,
        odd > 0 ? <span className="badt">{odd} 项需要处理</span> : '没有异常',
        top[0] ? `占内存最多的是 ${top[0].label}` : '',
        <span className="lanes" aria-hidden="true">
          {top.map((p) => (
            <Lane key={p.name} name={p.label} value={p.memMb} max={top[0].memMb} label={fmtMb(p.memMb)} />
          ))}
        </span>
      )}
      {tool(
        'startup',
        <Power />,
        `${boot.length} 个开着`,
        bootMb >= 1 ? `运行中的占 ${fmtMb(bootMb)} 内存，每一段是一个程序` : '不含系统服务',
        <Strip parts={boot.map((p) => ({ key: p.key, name: p.name, value: p.mb }))} max={bootMb || 1} label="开机启动程序占用的内存" />
      )}
      {tool(
        'temp',
        <Trash2 />,
        `可清 ${fmtMb(safeMb)}`,
        safeMb < 1 ? '能放心删的已经清干净了' : '薄荷色部分删了没有影响，灰色建议留着',
        <SegBar label="缓存文件构成" parts={caches.map((c) => ({ key: c.id, value: c.sizeMb, tone: c.tier === 'safe' ? 'khi' : 'k3' }))} />
      )}
      {tool(
        'tuning',
        <SlidersHorizontal />,
        `${tuned}/${tunings.length} 已调好`,
        'Windows 自带的省电和休眠设置',
        <span className="pips" aria-hidden="true">
          {tunings.map((t) => (
            <i key={t.id} className={t.isOptimized ? 'hi' : undefined} />
          ))}
        </span>
      )}
      {hw && (
        <section className="tile hwline sm">
          <Monitor />
          <span>
            <span className="mut">处理器</span> {hw.cpuName}
          </span>
          <span>
            <span className="mut">显卡</span> {hw.gpuName}
          </span>
          <span>
            <span className="mut">内存</span> {Math.round(hw.totalRamGb)} GB
          </span>
        </section>
      )}
    </div>
  );
};
