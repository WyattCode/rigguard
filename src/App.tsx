import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { CheckCircle2, AlertCircle, X, Minus, Square, Copy } from 'lucide-react';
import type {
  ActionItem,
  SnapshotRecord,
  SystemScanReport,
  UserConfig
} from '../electron/engine/types';
import { OverviewPage } from './pages/OverviewPage';
import { ServicesPage } from './pages/ServicesPage';
import { TempCachePage } from './pages/TempCachePage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { DiffConfirmModal } from './components/DiffConfirmModal';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { btnPrimary } from './components/ui';
import appIcon from './assets/icon.png';

export type NavPage = 'overview' | 'services' | 'temp' | 'tuning' | 'rollback';

export function computeHealthScore(report: SystemScanReport | null): number {
  if (!report) return 100;
  let score = 100;
  for (const an of report.anomalies) {
    score -= an.severity === 'high' ? 14 : 6;
  }
  const unoptimizedTunings = report.tunings.filter((t) => !t.isOptimized).length;
  score -= unoptimizedTunings * 4;
  const safeMb = report.caches
    .filter((c) => c.tier === 'safe' && !c.requiresAdmin)
    .reduce((a, b) => a + b.sizeMb, 0);
  if (safeMb > 500) score -= 5;
  else if (safeMb > 150) score -= 2;
  if (report.hardware.dpcPct > 2) score -= 8;
  return Math.max(40, Math.min(100, score));
}

interface NavEntry {
  id: Exclude<NavPage, 'overview'>;
  no: string;
  label: string;
  value: React.ReactNode;
  note: string;
  warn?: boolean;
}

export default function App() {
  const [page, setPage] = useState<NavPage>('overview');
  const [report, setReport] = useState<SystemScanReport | null>(null);
  const [config, setConfig] = useState<UserConfig | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [scanning, setScanning] = useState(false);
  const [dailyCleaning, setDailyCleaning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [selectedActions, setSelectedActions] = useState<Map<string, ActionItem>>(new Map());
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [isMaximized, setIsMaximized] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
  }, []);

  const refreshSnapshots = useCallback(async () => {
    try {
      setSnapshots(await window.rigguard.listSnapshots());
    } catch {
      // ignore
    }
  }, []);

  const runScan = useCallback(async () => {
    setScanning(true);
    try {
      const [scanRes, cfgRes, snapRes] = await Promise.all([
        window.rigguard.scan(),
        window.rigguard.getConfig(),
        window.rigguard.listSnapshots()
      ]);
      setReport(scanRes);
      setConfig(cfgRes);
      setSnapshots(snapRes);
      setSelectedActions(new Map());
    } catch (e) {
      showToast('error', `体检失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setScanning(false);
    }
  }, [showToast]);

  useEffect(() => {
    runScan();
  }, [runScan]);

  // Sync zoom & maximize state from Electron main process
  useEffect(() => {
    window.rigguard.winIsMaximized().then(setIsMaximized).catch(() => {});
    const offZoom = window.rigguard.onZoomChanged(setZoomPct);
    const offMax = window.rigguard.onMaximizeChanged(setIsMaximized);
    return () => {
      offZoom();
      offMax();
    };
  }, []);

  // Global Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleDailyClean = useCallback(async () => {
    setDailyCleaning(true);
    try {
      const res = await window.rigguard.dailyClean();
      showToast(res.success ? 'success' : 'error', res.message);
      await runScan();
    } catch (e) {
      showToast('error', `日清失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDailyCleaning(false);
    }
  }, [runScan, showToast]);

  const handleToggleAction = (action: ActionItem) => {
    setSelectedActions((prev) => {
      const next = new Map(prev);
      if (next.has(action.id)) next.delete(action.id);
      else next.set(action.id, action);
      return next;
    });
  };

  const handleConfirmExecute = async () => {
    const list = Array.from(selectedActions.values());
    if (list.length === 0) return;
    setExecuting(true);
    try {
      const res = await window.rigguard.execute(list);
      setDiffModalOpen(false);
      if (res.success) {
        showToast('success', `已安全执行 ${list.length} 项变更并生成快照（${res.snapshotId}），正在自动复检...`);
        setSelectedActions(new Map());
        await runScan();
      } else {
        showToast('error', res.error || '执行未完成');
      }
    } catch (e) {
      setDiffModalOpen(false);
      showToast('error', `执行异常：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExecuting(false);
    }
  };

  const handleRollback = async (snapshotId: string, actionIds?: string[]) => {
    setRollingBackId(snapshotId);
    try {
      const res = await window.rigguard.rollback(snapshotId, actionIds);
      if (res.success) {
        showToast('success', `回滚成功（${res.logs.join(' / ')}），正在重新体检...`);
        await runScan();
      } else {
        showToast('error', res.error || '回滚未执行');
      }
    } catch (e) {
      showToast('error', `回滚异常：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRollingBackId(null);
      await refreshSnapshots();
    }
  };

  const handleUpdateWhitelist = async (nextList: string[]) => {
    if (!config) return;
    const saved = await window.rigguard.saveConfig({ ...config, whitelistProcesses: nextList });
    setConfig(saved);
    showToast('success', '白名单已更新，正在刷新体检结果...');
    await runScan();
  };

  const commands = useMemo<CommandEntry[]>(
    () => [
      {
        id: 'cmd_daily',
        label: '一键安全日清（无 UAC）',
        hint: '清理 %TEMP% 过期临时文件与历史崩溃转储，不动开发/着色器缓存',
        keywords: 'clean temp daily 日清 临时 清理',
        category: '快捷动作',
        icon: 'clean',
        run: () => handleDailyClean()
      },
      {
        id: 'cmd_scan',
        label: '立即重新 3 秒深度体检',
        hint: '刷新进程 CPU 差分、句柄泄漏雷达与防复活状态',
        keywords: 'scan refresh 体检 刷新 扫描 句柄',
        category: '快捷动作',
        icon: 'scan',
        run: () => runScan()
      },
      {
        id: 'cmd_nav_overview',
        label: '前往：总览与日清',
        hint: '查看系统静谧状态与一句话结论',
        keywords: 'overview home 总览 首页',
        category: '页面跳转',
        icon: 'scan',
        run: () => setPage('overview')
      },
      {
        id: 'cmd_nav_services',
        label: '前往：进程监测与封印治理',
        hint: '查看异常项、封印列表与自定义白名单',
        keywords: 'services process adu asus onedrive ccleaner 进程 服务 封印 白名单',
        category: '页面跳转',
        icon: 'shield',
        run: () => setPage('services')
      },
      {
        id: 'cmd_nav_temp',
        label: '前往：临时文件与分层缓存',
        hint: '查看安全清理区与有效缓存保护区体积',
        keywords: 'cache temp storage 缓存 磁盘 空间',
        category: '页面跳转',
        icon: 'trash',
        run: () => setPage('temp')
      },
      {
        id: 'cmd_nav_tuning',
        label: '前往：Win11 原生护栏开关',
        hint: 'PCIe ASPM、USB 暂停、冷关机与 9950X3D 平衡锁',
        keywords: 'tuning power aspm usb fastboot 调优 护栏 开关 电源',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('tuning')
      },
      {
        id: 'cmd_nav_rollback',
        label: '前往：快照时间轴与一键回滚',
        hint: '按次或按单个模块还原历史变更',
        keywords: 'rollback snapshot undo 回滚 还原 快照',
        category: '页面跳转',
        icon: 'rollback',
        run: () => setPage('rollback')
      },
      {
        id: 'cmd_open_snap',
        label: '在资源管理器打开快照文件夹',
        hint: '%APPDATA%\\RigGuard\\snapshots',
        keywords: 'folder snapshots dir 快照目录 文件夹',
        category: '系统',
        icon: 'folder',
        run: () => window.rigguard.openSnapshotsDir()
      },
      {
        id: 'cmd_quit',
        label: '彻底退出 RigGuard（0 进程驻留）',
        hint: '立即销毁所有窗口与进程，释放 100% 内存',
        keywords: 'quit exit close 退出 关闭',
        category: '系统',
        icon: 'quit',
        run: () => window.rigguard.quit()
      }
    ],
    [handleDailyClean, runScan]
  );

  const score = computeHealthScore(report);
  const actionList = Array.from(selectedActions.values());

  const safeTempMb = report
    ? report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((a, b) => a + b.sizeMb, 0)
    : 0;
  const protectedGb = report
    ? report.caches.filter((c) => c.tier === 'protected').reduce((a, b) => a + b.sizeMb, 0) / 1024
    : 0;
  const cleanSealed = report ? report.sealedTargets.filter((t) => t.isClean).length : 0;
  const totalSealed = report ? report.sealedTargets.length : 0;
  const optimized = report ? report.tunings.filter((t) => t.isOptimized).length : 0;
  const totalTunings = report ? report.tunings.length : 0;
  const latestSnap = snapshots[0]
    ? new Date(snapshots[0].timestamp).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }).replace('/', '-')
    : null;

  const navItems: NavEntry[] = [
    {
      id: 'services',
      no: '01',
      label: '进程与封印',
      value: report ? (
        <>
          {cleanSealed}
          <span className="text-dim">/{totalSealed}</span>
        </>
      ) : (
        '--'
      ),
      note: !report ? '体检中' : report.anomalies.length > 0 ? `▲ ${report.anomalies.length} 项异常` : '全部干净',
      warn: !!report && report.anomalies.length > 0
    },
    {
      id: 'temp',
      no: '02',
      label: '临时与缓存',
      value: report ? (
        <>
          {safeTempMb.toFixed(1)}
          <span className="text-base text-dim"> MB</span>
        </>
      ) : (
        '--'
      ),
      note: report ? `另 ${protectedGb.toFixed(1)} GB 受保护` : '体检中'
    },
    {
      id: 'tuning',
      no: '03',
      label: '原生护栏',
      value: report ? (
        <>
          {optimized}
          <span className="text-dim">/{totalTunings}</span>
        </>
      ) : (
        '--'
      ),
      note: !report ? '体检中' : optimized < totalTunings ? `${totalTunings - optimized} 项待优化` : '全部到位'
    },
    {
      id: 'rollback',
      no: '04',
      label: '快照回滚',
      value: snapshots.length,
      note: latestSnap ? `最近 ${latestSnap}` : '暂无快照'
    }
  ];

  const hw = report?.hardware;
  const timeStr = report ? new Date(report.timestamp).toLocaleTimeString('zh-CN', { hour12: false }) : null;

  return (
    <div className="h-screen flex flex-col bg-ink text-paper font-sans">
      {/* Frameless titlebar */}
      <header
        onDoubleClick={() => window.rigguard.winToggleMaximize()}
        className="app-drag h-11 shrink-0 pl-10 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-6 min-w-0 font-mono text-xs">
          <button
            onClick={() => setPage('overview')}
            className="app-no-drag inline-flex items-center gap-2 font-bold tracking-[0.2em] cursor-pointer"
            title="回到总览"
          >
            <img src={appIcon} alt="" className="w-5 h-5 shrink-0" draggable={false} />
            RIGGUARD
          </button>
          <span className="text-dim truncate">
            {timeStr ? `${timeStr} 复检 · ${(report!.scanDurationMs / 1000).toFixed(1)} 秒` : '正在体检…'}
          </span>
        </div>

        <div className="flex items-center h-full shrink-0">
          {zoomPct !== 100 && (
            <button
              onClick={() => window.rigguard.setZoom(100)}
              className="app-no-drag mr-3 px-2.5 h-6 rounded-full border border-lime/50 text-lime font-mono text-[11px] cursor-pointer"
              title="点击或按 Ctrl+0 恢复 100% 缩放"
            >
              {zoomPct}% ↺
            </button>
          )}
          <button
            onClick={() => setPaletteOpen(true)}
            className="app-no-drag mr-3 hidden sm:inline-flex items-center h-7 px-3 rounded-full border border-rule text-dim hover:text-paper hover:border-paper/50 font-mono text-[11.5px] transition cursor-pointer"
          >
            Ctrl K · 指令
          </button>
          <div className="app-no-drag flex items-center h-full">
            <button
              onClick={() => window.rigguard.winMinimize()}
              className="h-full w-11 flex items-center justify-center text-dim hover:text-paper hover:bg-white/10 transition cursor-pointer"
              title="最小化"
              aria-label="最小化"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.rigguard.winToggleMaximize()}
              className="h-full w-11 flex items-center justify-center text-dim hover:text-paper hover:bg-white/10 transition cursor-pointer"
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
            >
              {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
            </button>
            <button
              onClick={() => window.rigguard.winClose()}
              className="h-full w-12 flex items-center justify-center text-dim hover:bg-[#e81123] hover:text-white transition cursor-pointer"
              title="关闭并彻底退出（0 常驻）"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Main column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {toast && (
            <div
              role="status"
              className={`mx-10 mb-2 shrink-0 px-4 py-2.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
                toast.kind === 'success' ? 'border-lime/40 text-lime' : 'border-ember/50 text-ember'
              }`}
            >
              <span className="flex items-center gap-2">
                {toast.kind === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                {toast.text}
              </span>
              <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100 cursor-pointer" aria-label="关闭提示">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <main className="flex-1 min-h-0 overflow-y-auto">
            {page === 'overview' && (
              <OverviewPage
                report={report}
                scanning={scanning}
                dailyCleaning={dailyCleaning}
                score={score}
                queuedCount={actionList.length}
                onScan={runScan}
                onDailyClean={handleDailyClean}
                onNavigate={setPage}
                onOpenDiff={() => setDiffModalOpen(true)}
              />
            )}
            {page !== 'overview' && (
              <div className="px-10 pt-4 pb-8">
                {page === 'services' && (
                  <ServicesPage
                    report={report}
                    config={config}
                    selectedActions={selectedActions}
                    onToggleAction={handleToggleAction}
                    onUpdateWhitelist={handleUpdateWhitelist}
                  />
                )}
                {page === 'temp' && (
                  <TempCachePage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />
                )}
                {page === 'tuning' && (
                  <TuningPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />
                )}
                {page === 'rollback' && (
                  <RollbackPage
                    snapshots={snapshots}
                    rollingBackId={rollingBackId}
                    onRollback={handleRollback}
                    onOpenFolder={() => window.rigguard.openSnapshotsDir()}
                  />
                )}
              </div>
            )}
          </main>

          {/* Queue strip on inner pages (overview shows the queue inline) */}
          {page !== 'overview' && actionList.length > 0 && (
            <div className="shrink-0 mx-10 mb-4 mt-1 px-5 py-3 rounded-full border border-lime/60 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                <span className="font-black text-lime font-mono mr-1.5">已选 {actionList.length} 项</span>
                <span className="text-dim">
                  · {actionList.some((a) => a.requiresAdmin) ? '合并 1 次 UAC' : '用户态 · 无 UAC'} · 先写快照再执行
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setSelectedActions(new Map())} className="px-3 h-9 text-sm text-dim hover:text-paper cursor-pointer">
                  清空
                </button>
                <button onClick={() => setDiffModalOpen(true)} className={`${btnPrimary} !h-9 !px-5`}>
                  预览 Diff 并安全执行 →
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right index nav */}
        <nav
          aria-label="主导航"
          className="w-[clamp(280px,28vw,372px)] shrink-0 border-l border-rule flex flex-col"
        >
          {navItems.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`group flex-1 min-h-[84px] px-7 flex flex-col justify-center text-left border-b border-rule transition cursor-pointer ${
                  active ? 'bg-raised' : 'hover:bg-raised'
                }`}
              >
                <div className="flex items-baseline justify-between font-mono text-xs text-dim">
                  <span className={active ? 'text-lime' : ''}>{item.no}</span>
                  <span className="transition-transform group-hover:translate-x-1.5" aria-hidden="true">
                    →
                  </span>
                </div>
                <div className={`mt-1 text-[clamp(17px,1.8vw,22px)] font-bold ${active ? 'text-lime' : ''}`}>{item.label}</div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="font-mono text-[clamp(26px,2.9vw,36px)] font-bold leading-[1.1] tabular-nums">{item.value}</span>
                  <span className={`text-[13px] ${item.warn ? 'text-ember font-bold' : 'text-dim'}`}>{item.note}</span>
                </div>
              </button>
            );
          })}
          <div className="shrink-0 px-7 py-3.5 font-mono text-[11.5px] leading-[1.9] text-dim">
            {hw ? (
              <>
                <div className="truncate">{hw.cpuName}</div>
                <div className="truncate">{hw.gpuName}</div>
                <div>
                  DPC {hw.dpcPct}% · 开机 {hw.uptimeHours} h · 空闲 {hw.freeRamGb} GB
                </div>
              </>
            ) : (
              <div>读取硬件基线…</div>
            )}
            <div>零托盘 · 零后台 · 关窗即退</div>
          </div>
        </nav>
      </div>

      <DiffConfirmModal
        open={diffModalOpen}
        actions={actionList}
        executing={executing}
        onCancel={() => setDiffModalOpen(false)}
        onConfirm={handleConfirmExecute}
      />
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
