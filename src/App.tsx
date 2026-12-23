import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { CheckCircle2, AlertCircle, X, Minus, Square, Copy, Home, ChevronLeft, LayoutGrid, RotateCcw, Settings } from 'lucide-react';
import type { ActionItem, FocusState, SnapshotRecord, SystemScanReport, UserConfig } from '../electron/engine/types';
import { HomePage, type Run } from './pages/HomePage';
import { ToolboxPage } from './pages/ToolboxPage';
import { ServicesPage } from './pages/ServicesPage';
import { TempCachePage } from './pages/TempCachePage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { StartupPage } from './pages/StartupPage';
import { SettingsPage } from './pages/SettingsPage';
import { DiffConfirmModal } from './components/DiffConfirmModal';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { btnGhost, btnPrimary } from './components/ui';
import { useTheme, THEME_LABEL, THEME_ORDER } from './theme';
import { PAGE_LABEL, PAGE_PURPOSE, TOOL_PAGES, ADMIN_ONE, ADMIN_NONE, type PageId } from './lib/labels';
import { diagnose, planOf, NO_PREFS, type Choices, type PlanProgram, type Prefs } from './lib/diagnose';
import { turnedOff, type TurnedOff } from './lib/turnedOff';
import type { UpdateState } from '../electron/engine/types';
import appIcon from './assets/icon.png';

export type NavPage = PageId;

const prefsOf = (cfg: UserConfig): Prefs => ({ kept: new Set(cfg.keptKeys), ignored: new Set(cfg.ignored.map((i) => i.key)) });

export default function App() {
  const { pref: themePref, setPref: setThemePref } = useTheme();
  const [page, setPage] = useState<NavPage>('overview');
  /** The home page only shows a verdict after the user asked for a check. */
  const [checked, setChecked] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [clean, setClean] = useState(false);
  /** Read with each scan, so defaults do not shift under the user's hands. */
  const [prefs, setPrefs] = useState<Prefs>(NO_PREFS);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [scanFailed, setScanFailed] = useState(false);
  const [restartAsked, setRestartAsked] = useState(false);
  /** A ref, so commands built earlier still see that a run is in progress. */
  const working = useRef(false);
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

  const runScan = useCallback(async (): Promise<SystemScanReport | null> => {
    setScanning(true);
    setScanFailed(false);
    try {
      const [scanRes, cfgRes, snapRes] = await Promise.all([window.iguard.scan(), window.iguard.getConfig(), window.iguard.listSnapshots()]);
      setReport(scanRes);
      setConfig(cfgRes);
      setPrefs(prefsOf(cfgRes));
      setSnapshots(snapRes);
      setSelectedActions(new Map());
      return scanRes;
    } catch (e) {
      setScanFailed(true);
      showToast('error', `体检失败：${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      setScanning(false);
    }
  }, [showToast]);

  // Opening the app only reads the settings and past changes; checking the computer is the user's call.
  useEffect(() => {
    window.iguard.getConfig().then(setConfig).catch(() => {});
    refreshSnapshots();
  }, [refreshSnapshots]);

  // The tool pages and the before/after figures need a report, so read one when they are opened.
  const needsReport = TOOL_PAGES.includes(page) || page === 'rollback';
  useEffect(() => {
    if (needsReport && !report && !scanning && !scanFailed) runScan();
  }, [needsReport, report, scanning, scanFailed, runScan]);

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
    window.iguard.updateState().then(setUpdate).catch(() => {});
    return window.iguard.onUpdateChanged(setUpdate);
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
      if (res.success) showToast('success', '已撤销所选更改，正在重新检查…');
      else showToast('error', res.error || '没有撤销成功');
      // Per-user switches are restored before the administrator prompt, so refresh either way.
      await runScan();
      return res.success;
    } catch (e) {
      showToast('error', `撤销失败：${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setRollingBackId(null);
      await refreshSnapshots();
    }
  };

  /** Turns back on everything that was switched off for one program, newest change first. */
  const handleRecover = async (entry: TurnedOff) => {
    for (const ref of entry.refs) {
      setRollingBackId(ref.snapshotId);
      try {
        const res = await window.iguard.rollback(ref.snapshotId, ref.actionIds);
        if (!res.success) {
          showToast('error', res.error || `「${entry.name}」没有恢复成功`);
          break;
        }
        if (ref === entry.refs[entry.refs.length - 1]) showToast('success', `已恢复「${entry.name}」。要现在就用它，手动打开一次。以后体检不会再替你勾选它。`);
      } catch (e) {
        showToast('error', `恢复失败：${e instanceof Error ? e.message : String(e)}`);
        break;
      }
    }
    await runScan();
    await refreshSnapshots();
    setRollingBackId(null);
  };

  const startCheck = () => {
    if (working.current) return;
    setRun(null);
    setChoices({});
    setClean(false);
    setChecked(true);
    runScan().then((r) => {
      if (!r) setChecked(false);
    });
  };

  /** The home page's one button: carry out the ticked plan, check again, show what changed. */
  const executePlan = async () => {
    if (!report || run || executing) return;
    const d = diagnose(report, prefs);
    const plan = planOf(d, choices, clean);
    if (plan.actions.length === 0) return;
    const started: Run = { before: report, groups: plan.groups, cleaned: clean && d.cleanActions.length > 0, step: 'backup' };
    working.current = true;
    setRun(started);
    setExecuting(true);
    const off = window.iguard.onExecStep((step) => setRun((r) => (r ? { ...r, step } : r)));
    let result: NonNullable<Run['result']>;
    try {
      const res = await window.iguard.execute(plan.actions);
      result = {
        snapshotId: res.snapshotId,
        error: res.success
          ? undefined
          : res.uacCancelled
            ? '你在 Windows 的确认框里点了「否」，需要管理员权限的部分没有执行。可以重新体检后再试。'
            : res.error || '有一部分没有执行成功。'
      };
    } catch (e) {
      result = { error: `执行时出错：${e instanceof Error ? e.message : String(e)}` };
    } finally {
      off();
    }
    setRun((r) => (r ? { ...r, step: 'done' } : r));
    const after = await runScan();
    working.current = false;
    setExecuting(false);
    if (!after) {
      // Without a second check there is nothing honest to compare.
      setRun(null);
      setChecked(false);
      showToast('error', '处理已经执行，但没能重新检查。请到「更改记录」核对。');
      return;
    }
    setRun((r) => (r ? { ...r, result } : r));
  };

  const finishRun = () => {
    setRun(null);
    setChecked(false);
  };

  const undoRun = async (snapshotId: string) => {
    if (await handleRollback(snapshotId)) finishRun();
  };

  const restart = async () => {
    setRestartAsked(false);
    await window.iguard.restart();
  };

  // Unticking is remembered for next time, and ticking forgets it again.
  const tick = (programs: PlanProgram[], on: boolean) => {
    setChoices((prev) => ({ ...prev, ...Object.fromEntries(programs.map((p) => [p.id, on])) }));
    const keys = on ? programs.flatMap((p) => p.keys ?? [p.programKey]) : programs.map((p) => p.programKey);
    window.iguard.keepPrograms(keys, !on).then(setConfig).catch(() => {});
  };

  const ignore = async (key: string, name: string, on: boolean) => {
    try {
      const next = await window.iguard.ignoreProgram(key, name, on);
      setConfig(next);
      setPrefs((prev) => ({ ...prev, ignored: new Set(next.ignored.map((i) => i.key)) }));
      showToast('success', on ? `以后不再建议「${name}」，可以在设置里改回来` : `以后会重新建议「${name}」`);
    } catch (e) {
      showToast('error', `没有保存：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const installUpdate = async () => {
    if (!(await window.iguard.updateInstall())) showToast('error', '现在还不能安装，请等当前操作完成后再试');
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
        run: () => {
          setPage('overview');
          startCheck();
        }
      },
      {
        id: 'cmd_nav_toolbox',
        label: `前往：${PAGE_LABEL.toolbox}`,
        hint: PAGE_PURPOSE.toolbox,
        keywords: 'toolbox tools 工具 工具箱',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('toolbox')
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

  const actionList = Array.from(selectedActions.values());
  const resident = Boolean(config?.guardEnabled) || focus.active;
  const inTools = TOOL_PAGES.includes(page);
  const showQueue = inTools && actionList.length > 0;

  const navItem = (id: NavPage, icon: React.ReactNode, active: boolean) => (
    <button
      onClick={() => setPage(id)}
      aria-current={active ? 'page' : undefined}
      className={`relative flex items-center gap-3 h-10 px-3 rounded-md text-left text-sm transition cursor-pointer ${active ? 'bg-sel font-semibold' : 'hover:bg-sel/70'}`}
    >
      {active && <span className="absolute left-0 top-3 bottom-3 w-[3px] rounded-sm bg-accent" aria-hidden="true" />}
      {icon}
      {PAGE_LABEL[id]}
    </button>
  );

  return (
    <div className="h-screen flex flex-col bg-win text-fg font-sans">
      {/* Frameless titlebar */}
      <header onDoubleClick={() => window.iguard.winToggleMaximize()} className="app-drag h-10 shrink-0 pl-4 flex items-center justify-between gap-3 text-xs">
        <span className="inline-flex items-center gap-2">
          <img src={appIcon} alt="" className="w-4 h-4 shrink-0" draggable={false} />
          iGuard
        </span>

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
        <nav aria-label="主导航" className="w-[184px] shrink-0 px-2 py-2 flex flex-col gap-0.5">
          {navItem('overview', <Home className="w-[18px] h-[18px]" />, page === 'overview')}
          {navItem('toolbox', <LayoutGrid className="w-[18px] h-[18px]" />, page === 'toolbox' || inTools)}
          {navItem('rollback', <RotateCcw className="w-[18px] h-[18px]" />, page === 'rollback')}
          <div className="mt-auto flex flex-col gap-0.5">
            {update?.status === 'ready' && (
              <div className="mb-2 rounded-lg border border-line bg-card p-3" role="status">
                <div className="text-[13px] font-semibold">新版本 {update.version} 已就绪</div>
                <p className="mt-0.5 text-xs text-mute">{config?.autoUpdate === false ? '点下面按钮才会安装' : '退出时自动安装'}</p>
                <button onClick={installUpdate} disabled={executing || rollingBackId !== null} className={`${btnPrimary} w-full mt-2 !h-8 !px-2 !text-[13px]`}>
                  重启更新
                </button>
              </div>
            )}
            {focus.active && <span className="px-3 pb-1 text-xs text-warn">专注模式中</span>}
            {navItem('settings', <Settings className="w-[18px] h-[18px]" />, page === 'settings')}
          </div>
        </nav>

        {/* Content */}
        <div className="flex-1 min-w-0 flex flex-col bg-bg border-l border-t border-line rounded-tl-[10px] overflow-hidden">
          <main className="flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] pl-10 pr-[30px] pb-4">
            <div className="max-w-[1000px] min-h-full mx-auto flex flex-col">
              <div className="flex-1 flex flex-col">
                {inTools && (
                  <button
                    onClick={() => setPage('toolbox')}
                    className="self-start mt-3 -ml-1 inline-flex items-center gap-1 h-8 px-1 text-[13px] text-mute hover:text-fg cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                    {PAGE_LABEL.toolbox}
                  </button>
                )}
                {inTools && !report && (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center" role="status">
                    <p className="text-base">{scanFailed ? '没能读到电脑的状态' : '正在读取电脑状态，约 10 秒…'}</p>
                    {scanFailed && (
                      <button onClick={() => runScan()} className={btnGhost}>
                        再试一次
                      </button>
                    )}
                  </div>
                )}
                {page === 'overview' && (
                  <HomePage
                    report={checked ? report : null}
                    scanning={checked && scanning}
                    run={run}
                    snapshots={snapshots}
                    undoing={rollingBackId !== null}
                    choices={choices}
                    prefs={prefs}
                    clean={clean}
                    onTick={tick}
                    onIgnore={(p) => ignore(p.programKey, p.name, true)}
                    onClean={setClean}
                    onCheck={startCheck}
                    onExecute={executePlan}
                    onUndo={undoRun}
                    onDone={finishRun}
                    onRestart={() => setRestartAsked(true)}
                    onOpen={setPage}
                  />
                )}
                {page === 'toolbox' && <ToolboxPage report={report} onOpen={setPage} />}
                {page === 'startup' && <StartupPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />}
                {page === 'settings' && (
                  <SettingsPage
                    config={config}
                    onChange={saveSettings}
                    theme={themePref}
                    onTheme={setThemePref}
                    update={update}
                    onCheckUpdate={() => window.iguard.updateCheck()}
                    onInstallUpdate={installUpdate}
                    onUnignore={(key, name) => ignore(key, name, false)}
                  />
                )}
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
                  <TempCachePage
                    report={report}
                    selectedActions={selectedActions}
                    onToggleAction={handleToggleAction}
                    onDailyClean={handleDailyClean}
                    cleaning={dailyCleaning}
                  />
                )}
                {page === 'tuning' && <TuningPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />}
                {page === 'rollback' && (
                  <RollbackPage
                    turnedOff={turnedOff(snapshots, report)}
                    onRecover={handleRecover}
                    snapshots={snapshots}
                    history={report?.history ?? []}
                    rollingBackId={rollingBackId}
                    onRollback={handleRollback}
                    onResetHistory={handleResetHistory}
                    onOpenFolder={() => window.iguard.openSnapshotsDir()}
                  />
                )}
              </div>

              {/* Queue bar for the tool pages, once something is selected.
                  Sticky inside the scroll area so it shares the exact content width. */}
              {showQueue && (
                <div className="sticky bottom-4 z-10 mt-3 bg-card border border-line rounded-[10px] shadow-bar pl-[18px] pr-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[13px] text-mute">
                    已选 <b className="text-fg tabular-nums">{actionList.length}</b> 项 ·{' '}
                    {actionList.some((a) => a.requiresAdmin) ? ADMIN_ONE : ADMIN_NONE} · 执行前自动备份
                  </span>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setSelectedActions(new Map())} className="px-3 h-8 text-[13px] text-mute hover:text-fg cursor-pointer">
                      清空
                    </button>
                    <button onClick={() => setDiffModalOpen(true)} disabled={Boolean(run && !run.result)} className={`${btnPrimary} !h-8 !px-4 !text-[13px]`}>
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
      <ConfirmDialog
        open={restartAsked}
        title="现在重启电脑？"
        text="请先保存正在编辑的文件。点「重启」后 5 秒开始重启。"
        confirm="重启"
        onCancel={() => setRestartAsked(false)}
        onConfirm={restart}
      />
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
