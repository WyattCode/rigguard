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
  Moon,
  Power,
  Settings
} from 'lucide-react';
import type {
  ActionItem,
  FocusState,
  SnapshotRecord,
  SystemScanReport,
  UserConfig
} from '../electron/engine/types';
import { OverviewPage } from './pages/OverviewPage';
import { ServicesPage } from './pages/ServicesPage';
import { TempCachePage } from './pages/TempCachePage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { StartupPage } from './pages/StartupPage';
import { SettingsPage } from './pages/SettingsPage';
import { DiffConfirmModal } from './components/DiffConfirmModal';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { btnPrimary } from './components/ui';
import { useTheme, THEME_LABEL, THEME_ORDER, type ThemePref } from './theme';
import { PAGE_LABEL, PAGE_PURPOSE, ADMIN_ONE, ADMIN_NONE } from './lib/labels';
import appIcon from './assets/icon.png';

export type NavPage = 'overview' | 'services' | 'startup' | 'temp' | 'tuning' | 'rollback' | 'settings';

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
  for (const al of report.alerts) score -= al.severity === 'high' ? 14 : 6;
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
  const [focus, setFocus] = useState<FocusState>({ active: false, paused: [] });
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
      setSnapshots(await window.iguard.listSnapshots());
    } catch {
      // ignore
    }
  }, []);

  const runScan = useCallback(async () => {
    setScanning(true);
    try {
      const [scanRes, cfgRes, snapRes] = await Promise.all([
        window.iguard.scan(),
        window.iguard.getConfig(),
        window.iguard.listSnapshots()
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
    window.iguard.winIsMaximized().then(setIsMaximized).catch(() => {});
    const offZoom = window.iguard.onZoomChanged(setZoomPct);
    const offMax = window.iguard.onMaximizeChanged(setIsMaximized);
    return () => {
      offZoom();
      offMax();
    };
  }, []);

  useEffect(() => {
    window.iguard.focusState().then(setFocus).catch(() => {});
    return window.iguard.onFocusChanged(setFocus);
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
      const res = await window.iguard.dailyClean();
      showToast(res.success ? 'success' : 'error', res.message);
      await runScan();
    } catch (e) {
      showToast('error', `一键清理失败：${e instanceof Error ? e.message : String(e)}`);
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
      const res = await window.iguard.execute(list);
      setDiffModalOpen(false);
      // A cancelled prompt or one failed item can still leave other changes made; show the real state.
      const userLevel = list.some((a) => !a.requiresAdmin);
      const changed = res.success || (Boolean(res.snapshotId) && (!res.uacCancelled || userLevel));
      if (res.success) {
        showToast('success', `已完成 ${list.length} 项更改，执行前已自动备份，可在「${PAGE_LABEL.rollback}」里撤销。正在重新检查…`);
      } else {
        const rest = res.uacCancelled && userLevel ? '其余不需要管理员权限的项目已经执行。' : '';
        showToast('error', `${res.error || '执行未完成'}${rest}`);
      }
      if (changed) {
        setSelectedActions(new Map());
        await runScan();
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
      const res = await window.iguard.rollback(snapshotId, actionIds);
      if (res.success) {
        showToast('success', '已撤销所选更改，正在重新检查…');
        await runScan();
      } else {
        showToast('error', res.error || '没有撤销成功');
        // Per-user switches are restored before the administrator prompt, so refresh anyway.
        await runScan();
      }
    } catch (e) {
      showToast('error', `撤销失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRollingBackId(null);
      await refreshSnapshots();
    }
  };

  const saveSettings = async (patch: Partial<UserConfig>) => {
    if (!config) return;
    try {
      setConfig(await window.iguard.saveConfig({ ...config, ...patch }));
    } catch (e) {
      showToast('error', `设置没有保存：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleUpdateWhitelist = async (nextList: string[]) => {
    if (!config) return;
    await saveSettings({ whitelistProcesses: nextList });
    showToast('success', '白名单已更新，正在重新检查…');
    await runScan();
  };

  const handleFocusStart = async () => {
    try {
      const state = await window.iguard.focusStart(config?.focusList ?? []);
      setFocus(state);
      showToast(state.active ? 'success' : 'error', state.active ? `专注模式已开始，暂停了 ${state.paused.length} 个进程` : '名单里的程序现在没有在运行');
    } catch (e) {
      showToast('error', `专注模式没有启动：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleFocusStop = async () => {
    setFocus(await window.iguard.focusStop());
    showToast('success', '专注模式已结束，程序已恢复');
  };

  const handleResetHistory = async () => {
    await window.iguard.resetHistory();
    await runScan();
  };

  const commands = useMemo<CommandEntry[]>(
    () => [
      {
        id: 'cmd_daily',
        label: '一键清理临时文件',
        hint: '清掉过期的临时文件和崩溃记录，不动开发和显卡缓存，无需管理员权限',
        keywords: 'clean temp daily 清理 日清 临时 垃圾',
        category: '快捷操作',
        icon: 'clean',
        run: () => handleDailyClean()
      },
      {
        id: 'cmd_scan',
        label: '重新检查电脑',
        hint: '约 10 秒，只读检查，不会改动任何东西',
        keywords: 'scan refresh 体检 检查 刷新 扫描 句柄',
        category: '快捷操作',
        icon: 'scan',
        run: () => runScan()
      },
      {
        id: 'cmd_nav_overview',
        label: `前往：${PAGE_LABEL.overview}`,
        hint: PAGE_PURPOSE.overview,
        keywords: 'overview home 总览 概览 首页',
        category: '页面跳转',
        icon: 'scan',
        run: () => setPage('overview')
      },
      {
        id: 'cmd_nav_services',
        label: `前往：${PAGE_LABEL.services}`,
        hint: PAGE_PURPOSE.services,
        keywords: 'services process adu asus onedrive ccleaner 进程 服务 封印 白名单 后台 后台程序 偷跑 占用',
        category: '页面跳转',
        icon: 'shield',
        run: () => setPage('services')
      },
      {
        id: 'cmd_nav_startup',
        label: `前往：${PAGE_LABEL.startup}`,
        hint: PAGE_PURPOSE.startup,
        keywords: 'startup autorun boot 开机 启动 自启 自启动 开机启动',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('startup')
      },
      {
        id: 'cmd_nav_settings',
        label: `前往：${PAGE_LABEL.settings}`,
        hint: PAGE_PURPOSE.settings,
        keywords: 'settings guard tray schedule 设置 守护 托盘 定期 自动清理',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('settings')
      },
      {
        id: 'cmd_nav_temp',
        label: `前往：${PAGE_LABEL.temp}`,
        hint: PAGE_PURPOSE.temp,
        keywords: 'cache temp storage 缓存 磁盘 空间 空间清理 清理空间 临时 垃圾 清理',
        category: '页面跳转',
        icon: 'trash',
        run: () => setPage('temp')
      },
      {
        id: 'cmd_nav_tuning',
        label: `前往：${PAGE_LABEL.tuning}`,
        hint: PAGE_PURPOSE.tuning,
        keywords: 'tuning power aspm usb fastboot 调优 优化 性能优化 系统性能设置 护栏 开关 电源 休眠 设置',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('tuning')
      },
      {
        id: 'cmd_nav_rollback',
        label: `前往：${PAGE_LABEL.rollback}`,
        hint: PAGE_PURPOSE.rollback,
        keywords: 'rollback snapshot undo 回滚 还原 快照 备份 撤销 撤销更改 更改记录 记录',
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
        label: '打开备份文件夹',
        hint: '每次修改前的自动备份都存放在这里',
        keywords: 'folder snapshots dir 快照目录 备份 文件夹',
        category: '系统',
        icon: 'folder',
        run: () => window.iguard.openSnapshotsDir()
      },
      {
        id: 'cmd_quit',
        label: '退出 iGuard',
        hint: '完全关闭，包括托盘里的后台守护',
        keywords: 'quit exit close 退出 关闭',
        category: '系统',
        icon: 'quit',
        run: () => window.iguard.quit()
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
    { id: 'overview', label: PAGE_LABEL.overview, icon: <Home className="w-[18px] h-[18px]" /> },
    {
      id: 'services',
      label: PAGE_LABEL.services,
      icon: <ShieldCheck className="w-[18px] h-[18px]" />,
      badge: report && report.anomalies.length > 0 ? `▲ ${report.anomalies.length}` : undefined,
      warn: true
    },
    {
      id: 'startup',
      label: PAGE_LABEL.startup,
      icon: <Power className="w-[18px] h-[18px]" />,
      badge: report ? String(report.startup.filter((i) => i.enabled).length) : undefined
    },
    {
      id: 'temp',
      label: PAGE_LABEL.temp,
      icon: <Trash2 className="w-[18px] h-[18px]" />,
      badge: report ? `${safeTempMb.toFixed(0)} MB` : undefined
    },
    { id: 'tuning', label: PAGE_LABEL.tuning, icon: <SlidersHorizontal className="w-[18px] h-[18px]" /> },
    {
      id: 'rollback',
      label: PAGE_LABEL.rollback,
      icon: <RotateCcw className="w-[18px] h-[18px]" />,
      badge: snapCount > 0 ? String(snapCount) : undefined
    },
    { id: 'settings', label: PAGE_LABEL.settings, icon: <Settings className="w-[18px] h-[18px]" /> }
  ];
  const resident = Boolean(config?.guardEnabled) || focus.active;

  const hw = report?.hardware;
  const timeStr = report ? new Date(report.timestamp).toLocaleTimeString('zh-CN', { hour12: false }) : null;
  const showQueue = page === 'overview' || actionList.length > 0;
  const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(themePref) + 1) % THEME_ORDER.length];

  return (
    <div className="h-screen flex flex-col bg-bg text-fg font-sans">
      {/* Frameless titlebar */}
      <header
        onDoubleClick={() => window.iguard.winToggleMaximize()}
        className="app-drag h-9 shrink-0 pl-3.5 flex items-center justify-between gap-3 text-xs"
      >
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={() => setPage('overview')}
            className="app-no-drag inline-flex items-center gap-2 cursor-pointer"
            title="回到概览"
          >
            <img src={appIcon} alt="" className="w-4 h-4 shrink-0" draggable={false} />
            iGuard
          </button>
          <span className="text-mute truncate">
            {timeStr ? `${timeStr} 复检 · ${(report!.scanDurationMs / 1000).toFixed(1)} 秒` : '正在体检…'}
          </span>
        </div>

        <div className="flex items-center h-full shrink-0">
          {zoomPct !== 100 && (
            <button
              onClick={() => window.iguard.setZoom(100)}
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
            Ctrl K · 搜索功能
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
              onClick={() => window.iguard.winMinimize()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-sel transition cursor-pointer"
              title="最小化"
              aria-label="最小化"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.iguard.winToggleMaximize()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-sel transition cursor-pointer"
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
            >
              {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
            </button>
            <button
              onClick={() => window.iguard.winClose()}
              className="h-full w-[46px] flex items-center justify-center text-fg hover:bg-[#e81123] hover:text-white transition cursor-pointer"
              title={resident ? '关闭窗口，iGuard 留在托盘' : '关闭并彻底退出'}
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
            <div>{focus.active ? '专注模式中' : config?.guardEnabled ? '后台守护已开启 · 关窗进托盘' : '无后台常驻 · 关窗即退'}</div>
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
                onResetHistory={handleResetHistory}
              />
            )}
            {page === 'startup' && (
              <StartupPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />
            )}
            {page === 'settings' && <SettingsPage config={config} onChange={saveSettings} />}
            {page === 'services' && (
              <ServicesPage
                report={report}
                config={config}
                selectedActions={selectedActions}
                onToggleAction={handleToggleAction}
                onUpdateWhitelist={handleUpdateWhitelist}
                focus={focus}
                onFocusStart={handleFocusStart}
                onFocusStop={handleFocusStop}
                onUpdateFocusList={(focusList) => saveSettings({ focusList })}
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
                onOpenFolder={() => window.iguard.openSnapshotsDir()}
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
                  ? '勾选要处理的项目；执行前会先自动备份'
                  : `${actionList.some((a) => a.requiresAdmin) ? ADMIN_ONE : ADMIN_NONE} · 执行前自动备份`}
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
                  查看更改并执行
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
