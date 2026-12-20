import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Activity,
  ShieldCheck,
  Trash2,
  Sliders,
  RotateCcw,
  Play,
  CheckCircle2,
  AlertCircle,
  X,
  Minus,
  Square,
  Copy
} from 'lucide-react';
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

type NavPage = 'overview' | 'services' | 'temp' | 'tuning' | 'rollback';

function computeHealthScore(report: SystemScanReport | null): number {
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
        hint: '查看系统静谧状态与实时雷达',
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
  const ringCircumference = 2 * Math.PI * 18;
  const ringDash = (score / 100) * ringCircumference;
  const ringColor = score >= 90 ? '#34d399' : score >= 75 ? '#fbbf24' : '#fb7185';

  const safeTempMb = report
    ? report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((a, b) => a + b.sizeMb, 0)
    : 0;
  const actionList = Array.from(selectedActions.values());

  const navItems: Array<{ id: NavPage; label: string; icon: React.ReactNode; badge?: string; tone?: string }> = [
    { id: 'overview', label: '总览与日清', icon: <Activity className="w-4 h-4" /> },
    {
      id: 'services',
      label: '进程与封印',
      icon: <ShieldCheck className="w-4 h-4" />,
      badge: report && report.anomalies.length > 0 ? `${report.anomalies.length}` : undefined,
      tone: 'bg-[#fbbf24]/20 text-[#fbbf24]'
    },
    {
      id: 'temp',
      label: '临时与缓存',
      icon: <Trash2 className="w-4 h-4" />,
      badge: safeTempMb >= 1 ? `${safeTempMb.toFixed(0)}M` : undefined,
      tone: 'bg-[#38bdf8]/15 text-[#38bdf8]'
    },
    { id: 'tuning', label: '原生护栏开关', icon: <Sliders className="w-4 h-4" /> },
    {
      id: 'rollback',
      label: '快照回滚',
      icon: <RotateCcw className="w-4 h-4" />,
      badge: snapshots.length > 0 ? `${snapshots.length}` : undefined,
      tone: 'bg-white/10 text-[#cbd5e1]'
    }
  ];

  return (
    <div className="h-screen flex flex-col text-[#edf1f7]">
      {/* Custom Frameless Mica Titlebar (scales 1:1 with zoom — never overlaps content!) */}
      <header
        onDoubleClick={() => window.rigguard.winToggleMaximize()}
        className="app-drag h-[42px] shrink-0 border-b border-white/[0.08] bg-white/[0.02] pl-4 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#38bdf8]/20 border border-[#38bdf8]/40 text-[#38bdf8] flex items-center justify-center text-xs font-bold shrink-0">
            R
          </div>
          <span className="text-xs font-semibold tracking-wide text-white shrink-0">RigGuard</span>
          <span className="text-xs text-[#94a3b8] truncate">· Windows 11 静谧护航</span>
        </div>

        <div className="flex items-center h-full shrink-0">
          <div className="hidden md:flex items-center gap-2.5 text-xs font-mono text-[#94a3b8] pr-3">
            {zoomPct !== 100 && (
              <button
                onClick={() => window.rigguard.setZoom(100)}
                className="app-no-drag px-2 py-0.5 rounded-md bg-[#38bdf8]/15 text-[#38bdf8] hover:bg-[#38bdf8]/25 transition text-[11px] cursor-pointer"
                title="点击或按 Ctrl+0 恢复 100% 缩放"
              >
                {zoomPct}% ↺
              </button>
            )}
            {report && (
              <>
                <span>{report.hardware.displayMode}</span>
                <span>·</span>
                <span>{report.hardware.freeRamGb} GB Free</span>
              </>
            )}
          </div>

          {/* Scaled Win11 Window Control Buttons */}
          <div className="app-no-drag flex items-center h-full">
            <button
              onClick={() => window.rigguard.winMinimize()}
              className="h-full w-11 flex items-center justify-center text-[#cbd5e1] hover:bg-white/10 transition cursor-pointer"
              title="最小化"
              aria-label="最小化"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.rigguard.winToggleMaximize()}
              className="h-full w-11 flex items-center justify-center text-[#cbd5e1] hover:bg-white/10 transition cursor-pointer"
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
            >
              {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
            </button>
            <button
              onClick={() => window.rigguard.winClose()}
              className="h-full w-12 flex items-center justify-center text-[#cbd5e1] hover:bg-[#e81123] hover:text-white transition cursor-pointer"
              title="关闭并彻底退出（0 常驻）"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left Frosted Rail */}
        <aside className="w-60 shrink-0 border-r border-white/[0.08] bg-white/[0.015] p-4 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Live Health Ring Widget */}
            <div className="mica-panel rounded-2xl p-3.5 flex items-center gap-3">
              <svg viewBox="0 0 44 44" className="w-11 h-11 shrink-0">
                <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4" />
                <circle
                  cx="22"
                  cy="22"
                  r="18"
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="4"
                  strokeDasharray={`${ringDash.toFixed(1)} ${ringCircumference.toFixed(1)}`}
                  strokeLinecap="round"
                  transform="rotate(-90 22 22)"
                  className="transition-all duration-300"
                />
                <text x="22" y="26" textAnchor="middle" fill="#edf1f7" fontSize="12" fontWeight="700">
                  {report ? score : '--'}
                </text>
              </svg>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  {!report ? '体检中...' : score >= 95 ? '状态极佳' : score >= 80 ? '状态良好' : '建议处理'}
                </div>
                <div className="text-[11px] text-[#94a3b8] truncate">
                  {!report
                    ? '正在采集基线'
                    : `${report.anomalies.length} 波动 · ${report.sealedTargets.filter((t) => t.isClean).length}/${report.sealedTargets.length} 干净`}
                </div>
              </div>
            </div>

            {/* Navigation */}
            <nav className="space-y-1">
              {navItems.map((item) => {
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setPage(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs transition duration-150 ${
                      active
                        ? 'bg-white/[0.10] text-white font-semibold'
                        : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.045]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={active ? 'text-[#38bdf8]' : ''}>{item.icon}</span>
                      {item.label}
                    </span>
                    {item.badge && (
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${item.tone}`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Zero-Residency Footer Statement */}
          <div className="px-2 space-y-1 text-[11px] text-[#64748b] leading-relaxed">
            <div className="flex items-center gap-1.5 text-[#34d399] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34d399]"></span>
              按需模式 · 关窗即退
            </div>
            <div>零托盘 · 零后台服务 · 零自启</div>
          </div>
        </aside>

        {/* Right Frosted Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Toast */}
          {toast && (
            <div
              className={`mx-5 mt-3.5 px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                toast.kind === 'success'
                  ? 'border-[#34d399]/30 bg-[#34d399]/10 text-[#34d399]'
                  : 'border-[#fb7185]/30 bg-[#fb7185]/10 text-[#fb7185]'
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
              <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Main Scrollable Content */}
          <main className="flex-1 overflow-y-auto p-5">
            {page === 'overview' && (
              <OverviewPage
                report={report}
                scanning={scanning}
                dailyCleaning={dailyCleaning}
                onScan={runScan}
                onDailyClean={handleDailyClean}
                onNavigate={setPage}
              />
            )}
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
              <TempCachePage
                report={report}
                selectedActions={selectedActions}
                onToggleAction={handleToggleAction}
              />
            )}
            {page === 'tuning' && (
              <TuningPage
                report={report}
                selectedActions={selectedActions}
                onToggleAction={handleToggleAction}
              />
            )}
            {page === 'rollback' && (
              <RollbackPage
                snapshots={snapshots}
                rollingBackId={rollingBackId}
                onRollback={handleRollback}
                onOpenFolder={() => window.rigguard.openSnapshotsDir()}
              />
            )}
          </main>

          {/* Bottom Bar: Action Queue OR Signature Ctrl+K Command Strip */}
          <footer className="shrink-0 px-5 pb-3.5 pt-2">
            {actionList.length > 0 ? (
              <div className="mica-panel-strong rounded-xl px-4 py-2.5 flex items-center justify-between gap-4">
                <div className="text-xs text-[#cbd5e1]">
                  已勾选待处理队列：
                  <span className="font-mono font-bold text-[#38bdf8] mx-1">{actionList.length}</span>
                  项（{actionList.some((a) => a.requiresAdmin) ? '合并 1 次 UAC' : '用户态 · 无 UAC'}）
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedActions(new Map())}
                    className="px-3 py-1.5 rounded-lg text-xs text-[#94a3b8] hover:text-white transition"
                  >
                    清空
                  </button>
                  <button
                    onClick={() => setDiffModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-[#38bdf8] hover:bg-[#0ea5e9] text-[#08121c] transition"
                  >
                    <Play className="w-3.5 h-3.5" />
                    预览 Diff 并安全执行
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setPaletteOpen(true)}
                className="w-full mica-panel mica-hover rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer"
              >
                <div className="flex items-center gap-2.5 text-[#94a3b8]">
                  <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[11px] text-white">Ctrl K</span>
                  <span>快捷指令：一键日清 · 深度复检 · 护栏开关 · 快照回滚 · 彻底退出</span>
                </div>
                <span className="text-[#38bdf8] shrink-0">打开指令面板</span>
              </button>
            )}
          </footer>
        </div>
      </div>

      {/* Modals */}
      <DiffConfirmModal
        open={diffModalOpen}
        actions={actionList}
        executing={executing}
        onCancel={() => setDiffModalOpen(false)}
        onConfirm={handleConfirmExecute}
      />
      <CommandPalette
        open={paletteOpen}
        commands={commands}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
