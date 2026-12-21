import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  X,
  Minus,
  Square,
  Copy,
  Home,
  ShieldCheck,
  Trash2,
  SlidersHorizontal,
  RotateCcw,
  Monitor,
  Sun,
  Moon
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
import { btnPrimary } from './components/ui';
import { useTheme, THEME_LABEL, THEME_ORDER, type ThemePref } from './theme';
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
  id: NavPage;
  label: string;
  icon: React.ReactNode;
  badge?: string;
  warn?: boolean;
}

const THEME_ICON: Record<ThemePref, React.ReactNode> = {
  system: <Monitor className="w-3.5 h-3.5" />,
  light: <Sun className="w-3.5 h-3.5" />,
  dark: <Moon className="w-3.5 h-3.5" />
};

export default function App() {
  const { pref: themePref, setPref: setThemePref, cycle: cycleTheme } = useTheme();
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
  const [toast, setToast] = useState<{ id: number; kind: 'success' | 'error'; text: string } | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  // Success messages fade after a few seconds; errors stay until dismissed.
  useEffect(() => {
    if (!toast || toast.kind !== 'success') return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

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
      ...THEME_ORDER.map<CommandEntry>((p) => ({
        id: `cmd_theme_${p}`,
        label: `外观：${THEME_LABEL[p]}`,
        hint: p === 'system' ? '明暗随 Windows 设置自动切换（默认）' : `固定使用${THEME_LABEL[p]}主题`,
        keywords: 'theme dark light system appearance 主题 外观 深色 浅色 夜间 白天 黑夜 跟随系统',
        category: '系统',
        icon: 'theme',
        run: () => setThemePref(p)
      })),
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
    [handleDailyClean, runScan, setThemePref]
  );

  const score = computeHealthScore(report);
  const actionList = Array.from(selectedActions.values());

  const safeTempMb = report
    ? report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin).reduce((a, b) => a + b.sizeMb, 0)
    : 0;
  const snapCount = snapshots.length;

  const navItems: NavEntry[] = [
    { id: 'overview', label: '概览', icon: <Home className="w-[18px] h-[18px]" /> },
    {
      id: 'services',
      label: '进程与封印',
      icon: <ShieldCheck className="w-[18px] h-[18px]" />,
      badge: report && report.anomalies.length > 0 ? `▲ ${report.anomalies.length}` : undefined,
      warn: true
    },
    {
      id: 'temp',
      label: '临时与缓存',
      icon: <Trash2 className="w-[18px] h-[18px]" />,
      badge: report ? `${safeTempMb.toFixed(0)} MB` : undefined
    },
    { id: 'tuning', label: '原生护栏', icon: <SlidersHorizontal className="w-[18px] h-[18px]" /> },
    {
      id: 'rollback',
      label: '快照回滚',
      icon: <RotateCcw className="w-[18px] h-[18px]" />,
      badge: snapCount > 0 ? String(snapCount) : undefined
    }
  ];

  const hw = report?.hardware;
  const timeStr = report ? new Date(report.timestamp).toLocaleTimeString('zh-CN', { hour12: false }) : null;
  const showQueue = page === 'overview' || actionList.length > 0;
  const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(themePref) + 1) % THEME_ORDER.length];

  return (
    <div className="h-screen flex flex-col bg-bg text-fg font-sans">
      {/* Frameless titlebar */}
      <header
        onDoubleClick={() => window.rigguard.winToggleMaximize()}
        className="app-drag h-9 shrink-0 pl-3.5 flex items-center justify-between gap-3 text-xs"
      >
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={() => setPage('overview')}
            className="app-no-drag inline-flex items-center gap-2 cursor-pointer"
            title="回到概览"
          >
            <img src={appIcon} alt="" className="w-4 h-4 shrink-0" draggable={false} />
            RigGuard
          </button>
          <span className="text-mute truncate">
            {timeStr ? `${timeStr} 复检 · ${(report!.scanDurationMs / 1000).toFixed(1)} 秒` : '正在体检…'}
          </span>
        </div>

        <div className="flex items-center h-full shrink-0">
          {zoomPct !== 100 && (
            <button
              onClick={() => window.rigguard.setZoom(100)}
              className="app-no-drag mr-2 px-2.5 h-6 rounded-[5px] border border-line2 text-fg tabular-nums cursor-pointer hover:bg-sel"
              title="点击或按 Ctrl+0 恢复 100% 缩放"
            >
              {zoomPct}% ↺
            </button>
          )}
          <button
            onClick={() => setPaletteOpen(true)}
            className="app-no-drag mr-2 hidden sm:inline-flex items-center h-6 px-2.5 rounded-[5px] border border-line2 text-mute hover:text-fg hover:bg-sel transition cursor-pointer"
          >
            Ctrl K · 指令
          </button>
          <button
            onClick={cycleTheme}
            className="app-no-drag mr-2 inline-flex items-center gap-1.5 h-6 px-2.5 rounded-[5px] border border-line2 text-mute hover:text-fg hover:bg-sel transition cursor-pointer"
            title={`外观：${THEME_LABEL[themePref]}（点击切换为${THEME_LABEL[nextTheme]}）`}
            aria-label={`外观：${THEME_LABEL[themePref]}，点击切换为${THEME_LABEL[nextTheme]}`}
          >
            {THEME_ICON[themePref]}
            {THEME_LABEL[themePref]}
          </button>
          <div className="app-no-drag flex items-center h-full">
            <button
              onClick={() => window.rigguard.winMinimize()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-sel transition cursor-pointer"
              title="最小化"
              aria-label="最小化"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.rigguard.winToggleMaximize()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-sel transition cursor-pointer"
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
            >
              {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
            </button>
            <button
              onClick={() => window.rigguard.winClose()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-[#e81123] hover:text-white transition cursor-pointer"
              title="关闭并彻底退出（0 常驻）"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Left navigation */}
        <nav aria-label="主导航" className="w-60 shrink-0 px-2.5 py-1.5 flex flex-col gap-0.5">
          {navItems.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-md text-left text-sm transition cursor-pointer ${
                  active ? 'bg-sel' : 'hover:bg-sel/70'
                }`}
              >
                {active && <span className="absolute left-0 top-[11px] bottom-[11px] w-[3px] rounded-sm bg-accent" aria-hidden="true" />}
                {item.icon}
                <span className="flex-1">{item.label}</span>
                {item.badge && (
                  <span className={`text-xs font-normal tabular-nums ${item.warn ? 'text-warn font-semibold' : 'text-mute'}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
          <div className="mt-auto px-3 py-3 text-xs text-mute leading-[1.7]">
            {hw ? (
              <>
                <div className="truncate" title={hw.cpuName}>
                  {hw.cpuName}
                </div>
                <div className="truncate" title={hw.gpuName}>
                  {hw.gpuName}
                </div>
                <div className="tabular-nums">DPC {hw.dpcPct}% · 开机 {hw.uptimeHours} h</div>
                <div className="tabular-nums">空闲内存 {hw.freeRamGb} GB</div>
              </>
            ) : (
              <div>读取硬件基线…</div>
            )}
            <div>零托盘 · 零后台 · 关窗即退</div>
          </div>
        </nav>

        {/* Content */}
        <div className="flex-1 min-w-0 flex flex-col">
          <main className="flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] pl-[22px] pr-[30px] pb-4">
            <div className="max-w-[1070px] min-h-full flex flex-col">
              <div className="flex-1">
            {page === 'overview' && (
              <OverviewPage
                report={report}
                snapshots={snapshots}
                scanning={scanning}
                dailyCleaning={dailyCleaning}
                score={score}
                selectedActions={selectedActions}
                onToggleAction={handleToggleAction}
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

              {/* Queue bar: always on the overview, elsewhere only once something is selected.
                  Sticky inside the scroll area so it shares the exact content width. */}
          {showQueue && (
            <div className="sticky bottom-4 z-10 mt-3 bg-card border border-line rounded-lg shadow-bar pl-[18px] pr-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-mute">
                已选 <b className="text-fg tabular-nums">{actionList.length}</b> 项 ·{' '}
                {actionList.length === 0
                  ? '勾选后合并为一次 UAC，先写快照再执行'
                  : `${actionList.some((a) => a.requiresAdmin) ? '合并 1 次 UAC' : '用户态 · 无 UAC'} · 先写快照再执行`}
              </span>
              <div className="flex items-center gap-2">
                {actionList.length > 0 && (
                  <button onClick={() => setSelectedActions(new Map())} className="px-3 h-8 text-[13px] text-mute hover:text-fg cursor-pointer">
                    清空
                  </button>
                )}
                <button
                  onClick={() => setDiffModalOpen(true)}
                  disabled={actionList.length === 0}
                  className={`${btnPrimary} !h-8 !px-4 !text-[13px]`}
                >
                  预览 Diff 并执行
                </button>
              </div>
            </div>
          )}
            </div>
          </main>
        </div>
      </div>

      {toast && (
        <div
          key={toast.id}
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className={`fixed top-11 right-6 z-40 max-w-[min(560px,calc(100vw-48px))] px-4 py-2.5 rounded-lg border text-sm flex items-start justify-between gap-3 shadow-pop ${
            toast.kind === 'success' ? 'bg-okbg border-ok/40 text-ok' : 'bg-warnbg border-warn/50 text-warn'
          }`}
        >
          <span className="flex items-start gap-2">
            {toast.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            {toast.text}
          </span>
          <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100 cursor-pointer mt-0.5" aria-label="关闭提示">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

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
