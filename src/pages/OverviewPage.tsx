import React from 'react';
import { Sparkles, RefreshCw, ChevronRight } from 'lucide-react';
import type { SystemScanReport } from '../../electron/engine/types';

interface Props {
  report: SystemScanReport | null;
  scanning: boolean;
  dailyCleaning: boolean;
  onScan: () => void;
  onDailyClean: () => void;
  onNavigate: (page: 'overview' | 'services' | 'temp' | 'tuning' | 'rollback') => void;
}

export const OverviewPage: React.FC<Props> = ({
  report,
  scanning,
  dailyCleaning,
  onScan,
  onDailyClean,
  onNavigate
}) => {
  if (!report) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4 text-center py-20">
        <div className="w-12 h-12 rounded-2xl mica-panel-strong flex items-center justify-center text-[#38bdf8]">
          <RefreshCw className={`w-6 h-6 ${scanning ? 'animate-spin' : ''}`} />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-white">正在静默执行 3 秒只读体检...</h2>
          <p className="text-xs text-[#94a3b8]">采样进程 CPU 差分、内核句柄水位、封印防复活与分层缓存体积</p>
        </div>
      </div>
    );
  }

  const hw = report.hardware;
  const safeCleanMb = report.caches
    .filter((c) => c.tier === 'safe' && !c.requiresAdmin)
    .reduce((acc, c) => acc + c.sizeMb, 0);
  const protectedCacheGb =
    report.caches
      .filter((c) => c.tier === 'protected')
      .reduce((acc, c) => acc + c.sizeMb, 0) / 1024;
  const cleanSealedCount = report.sealedTargets.filter((t) => t.isClean).length;
  const totalSealedCount = report.sealedTargets.length;
  const onlineProtCount = report.protectedItems.filter((p) => p.isRunning).length;
  const timeStr = new Date(report.timestamp).toLocaleTimeString('zh-CN', { hour12: false });

  return (
    <div className="space-y-5">
      {/* Fluent Hero Action Strip */}
      <div className="mica-panel rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94a3b8]">
            <span className="inline-flex items-center gap-1.5 text-[#34d399] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34d399]"></span>
              {hw.isBalancedPlan ? `${hw.powerSchemeName}调度锁定` : hw.powerSchemeName}
            </span>
            <span>·</span>
            <span className="font-mono">
              {timeStr} 复核 · DPC {hw.dpcPct}% · 开机 {hw.uptimeHours}h
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
            {report.anomalies.length === 0 && safeCleanMb < 50
              ? '干完活了？当前系统很干净，随时可一键日清'
              : `发现 ${report.anomalies.length} 项后台波动 · ${safeCleanMb.toFixed(1)} MB 安全可清临时垃圾`}
          </h2>
          <p className="text-xs text-[#94a3b8] truncate">
            {hw.cpuName} · {hw.gpuName} ({hw.displayMode}) · 仅清过期临时文件，不动开发与显卡缓存
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={onDailyClean}
            disabled={dailyCleaning || scanning}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#38bdf8] hover:bg-[#0ea5e9] text-[#08121c] transition duration-150 disabled:opacity-50"
          >
            <Sparkles className={`w-4 h-4 ${dailyCleaning ? 'animate-pulse' : ''}`} />
            {dailyCleaning ? '日清中...' : '一键日清'}
          </button>
          <button
            onClick={onScan}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium mica-panel mica-hover text-white disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? '扫描中...' : '深度复检'}
          </button>
        </div>
      </div>

      {/* Grouped Native Settings Status List */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#94a3b8] px-1">系统静谧状态</div>
        <div className="mica-panel rounded-2xl divide-y divide-white/[0.08]">
          <button
            onClick={() => onNavigate('services')}
            className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition first:rounded-t-2xl"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-white">已封印后台与异常进程监控</div>
              <div className="text-xs text-[#94a3b8] truncate">
                {report.anomalies.length === 0
                  ? `华硕框架 / ADU / OneDrive / CCleaner7 / 爱奇艺全线 0 复活 · 当前共 ${hw.processCount} 进程 / ${hw.handleCount.toLocaleString()} 句柄`
                  : `当前波动：${report.anomalies.map((a) => `${a.processName} (${a.metricText})`).join('、')}`}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-medium font-mono ${
                  cleanSealedCount === totalSealedCount && report.anomalies.length === 0
                    ? 'bg-[#34d399]/15 text-[#34d399]'
                    : 'bg-[#fbbf24]/15 text-[#fbbf24]'
                }`}
              >
                {cleanSealedCount} / {totalSealedCount} 干净
              </span>
              <ChevronRight className="w-4 h-4 text-[#64748b]" />
            </div>
          </button>

          <button
            onClick={() => onNavigate('temp')}
            className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-white">安全可清垃圾 vs 有效加速缓存</div>
              <div className="text-xs text-[#94a3b8] truncate">
                安全区仅 {safeCleanMb.toFixed(1)} MB；开发包与显卡着色器缓存（约 {protectedCacheGb.toFixed(1)} GB）已隔离保护
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-xs text-[#38bdf8]">C: {hw.cFreeGb} GB 空闲</span>
              <ChevronRight className="w-4 h-4 text-[#64748b]" />
            </div>
          </button>

          <button
            onClick={() => onNavigate('tuning')}
            className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition last:rounded-b-2xl"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-white">核心硬件护栏与业务白名单</div>
              <div className="text-xs text-[#94a3b8] truncate">
                9950X3D 平衡锁 · 主板风扇温控 · UU 远程 · NVIDIA 虚拟声卡 · PCIe/USB/冷关机
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-[#34d399] font-medium">
                {onlineProtCount}/{report.protectedItems.length} 在线
              </span>
              <ChevronRight className="w-4 h-4 text-[#64748b]" />
            </div>
          </button>
        </div>
      </div>

      {/* Subtle Telemetry Radar Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="mica-panel rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#cbd5e1]">2 秒实时 CPU 活跃</span>
            <span className="font-mono text-[#64748b]">空闲内存 {hw.freeRamGb} GB</span>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {report.topByCpu.slice(0, 5).map((p) => (
              <div key={p.name} className="flex items-center justify-between py-2 text-xs">
                <span className="font-mono text-[#e2e8f0] truncate max-w-[175px]">
                  {p.name} <span className="text-[#64748b]">×{p.count}</span>
                </span>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className={p.cpuDeltaPct >= 12 ? 'text-[#fbbf24] font-semibold' : 'text-[#94a3b8]'}>
                    单核 {p.cpuDeltaPct}%
                  </span>
                  <span className="text-[#64748b] w-16 text-right">{p.wsMb} MB</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mica-panel rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#cbd5e1]">内核句柄水位雷达</span>
            <span className="font-mono text-[#64748b]">总计 {hw.handleCount.toLocaleString()}</span>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {report.topByHandles.slice(0, 5).map((p) => (
              <div key={p.name} className="flex items-center justify-between py-2 text-xs">
                <span className="font-mono text-[#e2e8f0] truncate max-w-[175px]">
                  {p.name} <span className="text-[#64748b]">×{p.count}</span>
                </span>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span
                    className={
                      p.handles >= 15000 && p.name.toLowerCase() !== 'svchost'
                        ? 'text-[#fb7185] font-semibold'
                        : 'text-[#94a3b8]'
                    }
                  >
                    {p.handles.toLocaleString()} hdl
                  </span>
                  <span className="text-[#64748b] w-16 text-right">{p.wsMb} MB</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
