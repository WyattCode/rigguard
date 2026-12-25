import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, ChevronLeft, Copy, Download, FolderOpen, Home, LayoutGrid, Minus, RotateCcw, Search, Settings, Square, Trash2, X } from 'lucide-react';
import type { BootEffect, ActionItem, FocusState, SnapshotRecord, SystemScanReport, UserConfig } from '../electron/engine/types';
import { HomePage, type Run } from './pages/HomePage';
import { ToolboxPage } from './pages/ToolboxPage';
import { ServicesPage } from './pages/ServicesPage';
import { JunkPage, junkChanged } from './pages/JunkPage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { StartupPage } from './pages/StartupPage';
import { SettingsPage } from './pages/SettingsPage';
import { DiffConfirmModal } from './components/DiffConfirmModal';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { useTheme, THEME_LABEL, THEME_ORDER } from './theme';
import { PAGE_LABEL, TOOL_PAGES, ADMIN_ONE, ADMIN_NONE, type PageId } from './lib/labels';
import { bootPrograms, diagnose, keyOf, outcomeOf, planOf, wantedOn, NO_PREFS, type Choices, type PlanProgram, type Prefs } from './lib/diagnose';
import { turnedOff, type TurnedOff } from './lib/turnedOff';
import type { UpdateState } from '../electron/engine/types';
import appIcon from './assets/icon.png';
import { readLastSeen, saveLastSeen } from './lib/lastSeen';
import { SideSplitter } from './components/SideSplitter';

export type NavPage = PageId;

const prefsOf = (cfg: UserConfig): Prefs => ({ kept: new Set(cfg.keptKeys), ignored: new Set(cfg.ignored.map((i) => i.key)) });

export default function App() {
  const { pref: themePref, setPref: setThemePref } = useTheme();
  const [page, setPage] = useState<NavPage>('overview');
  /** The home page only shows a verdict after the user asked for a check. */
  const [checked, setChecked] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  /** Read with each scan, so defaults do not shift under the user's hands. */
  const [prefs, setPrefs] = useState<Prefs>(NO_PREFS);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [scanFailed, setScanFailed] = useState(false);
  const [lastSeen, setLastSeen] = useState(readLastSeen);
  const [effect, setEffect] = useState<BootEffect | 'soon' | null>(null);
  /** Set once something is changed: the report is about earlier changes and would now mislead. */
  const effectOff = useRef(false);
  const dropEffect = () => {
    effectOff.current = true;
    setEffect(null);
  };
  const [restartAsked, setRestartAsked] = useState(false);
  const [cleanAsked, setCleanAsked] = useState(false);
  /** A ref, so commands built earlier still see that a run is in progress. */
  const working = useRef(false);
  /** Checks under way, read by commands that were built before the latest render. */
  const checking = useRef(0);
  const [report, setReport] = useState<SystemScanReport | null>(null);
  const [config, setConfig] = useState<UserConfig | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [scanning, setScanning] = useState(false);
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

  // keepQueue: a re-read after cleaning must not throw away what is waiting to be done in the toolbox.
  const runScan = useCallback(async (keepQueue?: boolean): Promise<SystemScanReport | null> => {
    checking.current += 1;
    setScanning(true);
    setScanFailed(false);
    try {
      const [scanRes, cfgRes, snapRes] = await Promise.all([window.iguard.scan(), window.iguard.getConfig(), window.iguard.listSnapshots()]);
      setReport(scanRes);
      setLastSeen(saveLastSeen(bootPrograms(scanRes), diagnose(scanRes, prefsOf(cfgRes)).headline));
      setConfig(cfgRes);
      setPrefs(prefsOf(cfgRes));
      setSnapshots(snapRes);
      // Buttons pass their click event here, so only a real true counts.
      if (keepQueue !== true) setSelectedActions(new Map());
      return scanRes;
    } catch (e) {
      setScanFailed(true);
      showToast('error', `体检失败：${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      checking.current -= 1;
      setScanning(false);
    }
  }, [showToast]);

  // What earlier changes came to, told after signing in again. It looks only at what was switched off.
  useEffect(() => {
    const KEY = 'iguard.effectSeen';
    let timer = 0;
    let gone = false;
    const read = () => {
      let seen: { at?: number; since?: number } = {};
      try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
        seen = typeof v === 'number' ? { at: v } : v || {};
      } catch {
        // Start over.
      }
      window.iguard
        .bootEffect(Number(seen.at) || 0, Number(seen.since) || 0)
        .then((e) => {
          if (gone || effectOff.current || !e) return;
          if ('waitMs' in e) {
            setEffect('soon');
            timer = window.setTimeout(read, e.waitMs + 1000);
            return;
          }
          setEffect(e);
          localStorage.setItem(KEY, JSON.stringify({ at: Date.parse(e.signedInAt), since: e.since }));
        })
        .catch(() => {});
    };
    read();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, []);

  // Opening the app only reads the settings and past changes; checking the computer is the user's call.
  useEffect(() => {
    window.iguard.getConfig().then(setConfig).catch(() => {});
    refreshSnapshots();
  }, [refreshSnapshots]);

  // The tool pages and the before/after figures need a report, so read one when they are opened.
  const needsReport = TOOL_PAGES.includes(page) || page === 'toolbox' || page === 'rollback';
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

  // A notification can ask for a page; anything that is not a page name is ignored.
  useEffect(() => {
    const go = (p: string) => {
      if (Object.hasOwn(PAGE_LABEL, p)) setPage(p as NavPage);
    };
    window.iguard.pendingPage().then(go).catch(() => {});
    return window.iguard.onGoto((p) => {
      go(p);
      // What the notification is about happened after the figures on screen were read.
      if (p === 'services' && checking.current === 0 && !working.current) runScan(true);
    });
  }, [runScan]);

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
    try {
      const res = await window.iguard.dailyClean();
      showToast(res.success ? 'success' : 'error', res.message);
      junkChanged();
      // Only to refresh a check already on screen; cleaning is no reason to start one.
      if (report) await runScan(true);
    } catch (e) {
      showToast('error', `清理失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [report, runScan, showToast]);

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
    dropEffect();
    try {
      const res = await window.iguard.execute(list);
      setDiffModalOpen(false);
      // A cancelled prompt or one failed item can still leave other changes made; show the real state.
      const userLevel = list.some((a) => !a.requiresAdmin);
      const changed = res.success || (Boolean(res.snapshotId) && (!res.uacCancelled || userLevel));
      if (res.success) {
        showToast('success', `改好了 ${list.length} 项，可在「${PAGE_LABEL.rollback}」撤销。正在重新体检…`);
      } else {
        const rest = res.uacCancelled && userLevel ? '其余不需要管理员权限的项目已经处理好。' : '';
        showToast('error', `${res.error || '没有处理完'}${rest}`);
      }
      if (changed) {
        setSelectedActions(new Map());
        // Switching a program off takes back an earlier wish to keep it.
        const offIds = new Set(list.filter((a) => a.kind === 'set_startup' && a.payload.enable !== true).map((a) => a.payload.startupId));
        const offKeys = (report?.startup ?? []).filter((s) => offIds.has(s.id)).map(keyOf);
        if (offKeys.some((k) => prefs.kept.has(k))) await window.iguard.keepPrograms(offKeys, false).catch(() => {});
        await runScan();
      }
    } catch (e) {
      setDiffModalOpen(false);
      showToast('error', `处理时出错：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExecuting(false);
    }
  };

  const handleRollback = async (snapshotId: string, actionIds?: string[]) => {
    dropEffect();
    setRollingBackId(snapshotId);
    try {
      const res = await window.iguard.rollback(snapshotId, actionIds);
      if (res.success) showToast('success', '已撤销所选更改，正在重新体检…');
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
    dropEffect();
    for (const ref of entry.refs) {
      setRollingBackId(ref.snapshotId);
      try {
        const res = await window.iguard.rollback(ref.snapshotId, ref.actionIds);
        if (!res.success) {
          showToast('error', res.error || `「${entry.name}」没有恢复成功`);
          break;
        }
        if (ref === entry.refs[entry.refs.length - 1]) showToast('success', `已恢复「${entry.name}」。现在要用的话，手动打开一次。`);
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
    setChecked(true);
    setScanFailed(false);
    // A check the user stopped watching is still running; wait for that one instead of starting another.
    if (checking.current === 0) runScan();
  };

  /** The home page's one button: carry out the ticked plan, check again, show what changed. */
  const executePlan = async () => {
    if (!report || run || executing) return;
    const d = diagnose(report, prefs);
    const plan = planOf(d, choices);
    if (plan.actions.length === 0) return;
    const started: Run = { before: report, groups: plan.groups, step: 'backup' };
    working.current = true;
    setRun(started);
    dropEffect();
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
            ? '你在 Windows 的确认框里点了「否」，需要管理员权限的部分没有处理。可以重新体检后再试。'
            : res.error || '有一部分没有处理成功。'
      };
    } catch (e) {
      result = { error: `处理时出错：${e instanceof Error ? e.message : String(e)}` };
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
      showToast('error', '处理已经执行，但没能重新体检。请到「更改记录」核对。');
      return;
    }
    // Write down what did not take, so it is not later counted as done.
    const { failed } = outcomeOf(started.groups, started.before, after);
    if (result.snapshotId && failed.length > 0) {
      await window.iguard.markFailed(result.snapshotId, failed);
      await refreshSnapshots();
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

  /** Something switched off before is on again and may stay on. */
  const keepOn = async (entry: TurnedOff) => {
    if (!entry.backOn) return;
    try {
      const next = await window.iguard.keepPrograms([keyOf(entry.backOn)], true);
      setConfig(next);
      setPrefs(prefsOf(next));
      showToast('success', `「${entry.name}」会一直开着，不再提示`);
    } catch (e) {
      showToast('error', `没有保存：${e instanceof Error ? e.message : String(e)}`);
    }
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
    showToast('success', '白名单已更新，正在重新体检…');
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
        label: '清理临时文件',
        hint: '只删过期临时文件和崩溃记录',
        keywords: 'clean temp daily 清理 日清 临时 垃圾',
        category: '快捷操作',
        icon: 'clean',
        run: () => setCleanAsked(true)
      },
      {
        id: 'cmd_scan',
        label: '重新体检',
        hint: '只检查，不改动',
        keywords: 'scan refresh 体检 检查 刷新 扫描 句柄',
        category: '快捷操作',
        icon: 'scan',
        run: () => {
          setPage('overview');
          startCheck();
        }
      },
      {
        id: 'cmd_nav_overview',
        label: `前往：${PAGE_LABEL.overview}`,
        keywords: 'overview home 总览 概览 首页',
        category: '页面跳转',
        icon: 'home',
        run: () => setPage('overview')
      },
      {
        id: 'cmd_nav_toolbox',
        label: `前往：${PAGE_LABEL.toolbox}`,
        keywords: 'toolbox tools 工具 工具箱',
        category: '页面跳转',
        icon: 'grid',
        run: () => setPage('toolbox')
      },
      {
        id: 'cmd_nav_services',
        label: `前往：${PAGE_LABEL.services}`,
        keywords: 'services process adu asus onedrive ccleaner 进程 服务 封印 白名单 后台 后台程序 偷跑 占用',
        category: '页面跳转',
        icon: 'shield',
        run: () => setPage('services')
      },
      {
        id: 'cmd_nav_startup',
        label: `前往：${PAGE_LABEL.startup}`,
        keywords: 'startup autorun boot 开机 启动 自启 自启动 开机启动',
        category: '页面跳转',
        icon: 'power',
        run: () => setPage('startup')
      },
      {
        id: 'cmd_nav_clean',
        label: `前往：${PAGE_LABEL.clean}`,
        keywords: 'junk clean cache temp storage recycle 缓存 磁盘 空间 空间清理 清理空间 临时 垃圾 清理 回收站 安装包 大文件',
        category: '页面跳转',
        icon: 'trash',
        run: () => setPage('clean')
      },
      {
        id: 'cmd_nav_tuning',
        label: `前往：${PAGE_LABEL.tuning}`,
        keywords: 'tuning power aspm usb fastboot 调优 优化 性能优化 系统性能设置 护栏 开关 电源 休眠 设置',
        category: '页面跳转',
        icon: 'sliders',
        run: () => setPage('tuning')
      },
      {
        id: 'cmd_nav_rollback',
        label: `前往：${PAGE_LABEL.rollback}`,
        keywords: 'rollback snapshot undo 回滚 还原 快照 备份 撤销 撤销更改 更改记录 记录',
        category: '页面跳转',
        icon: 'rollback',
        run: () => setPage('rollback')
      },
      {
        id: 'cmd_nav_settings',
        label: `前往：${PAGE_LABEL.settings}`,
        keywords: 'settings guard tray schedule 设置 守护 托盘 定期 自动清理',
        category: '页面跳转',
        icon: 'gear',
        run: () => setPage('settings')
      },
      ...THEME_ORDER.map<CommandEntry>((p) => ({
        id: `cmd_theme_${p}`,
        label: `外观：${THEME_LABEL[p]}`,
        keywords: 'theme dark light system appearance 主题 外观 深色 浅色 夜间 白天 黑夜 跟随系统',
        category: '系统',
        icon: 'theme',
        run: () => setThemePref(p)
      })),
      {
        id: 'cmd_open_snap',
        label: '打开备份文件夹',
        keywords: 'folder snapshots dir 快照目录 备份 文件夹',
        category: '系统',
        icon: 'folder',
        run: () => window.iguard.openSnapshotsDir()
      },
      {
        id: 'cmd_quit',
        label: '退出 iGuard',
        hint: '后台守护也会一起关闭',
        keywords: 'quit exit close 退出 关闭',
        category: '系统',
        icon: 'quit',
        run: () => window.iguard.quit()
      }
    ],
    [runScan, setThemePref]
  );

  const actionList = Array.from(selectedActions.values());
  const resident = Boolean(config?.guardEnabled) || focus.active;
  const inTools = TOOL_PAGES.includes(page);
  const showQueue = (inTools || page === 'toolbox' || page === 'rollback') && actionList.length > 0;

  const navItem = (id: NavPage, icon: React.ReactNode, active: boolean) => (
    <button className="navbtn app-no-drag" onClick={() => setPage(id)} aria-current={active ? 'page' : undefined}>
      {icon}
      {PAGE_LABEL[id]}
    </button>
  );

  return (
    <div className="app">
      <nav className="side-nav app-drag" aria-label="主导航">
        <div className="brand">
          <img src={appIcon} alt="" className="w-5 h-5 shrink-0" draggable={false} />
          iGuard
        </div>
        {navItem('overview', <Home />, page === 'overview')}
        {navItem('clean', <Trash2 />, page === 'clean')}
        {navItem('toolbox', <LayoutGrid />, page === 'toolbox' || inTools)}
        {navItem('rollback', <RotateCcw />, page === 'rollback')}
        {navItem('settings', <Settings />, page === 'settings')}
        <span className="flex-1" />
        {focus.active && <span className="px-3 pb-1 sm warnt">专注模式中</span>}
        {update?.status === 'ready' && (
          <button className="navbtn upd app-no-drag" onClick={installUpdate} disabled={executing || rollingBackId !== null} title={`新版本 ${update.version} 已下载好`}>
            <Download />
            {config?.autoUpdate === false ? '安装更新' : '重启更新'}
          </button>
        )}
        <button className="navbtn find app-no-drag" onClick={() => setPaletteOpen(true)} aria-label="搜索功能 (Ctrl K)">
          <Search />
          搜索
          <kbd>Ctrl K</kbd>
        </button>
      </nav>

      <div className="main">
        <header className="titlebar app-drag" onDoubleClick={() => window.iguard.winToggleMaximize()}>
          {zoomPct !== 100 && (
            <button onClick={() => window.iguard.setZoom(100)} className="app-no-drag btn mr-2 !min-h-0 !h-7 self-center tabular-nums" title="点击或按 Ctrl+0 恢复 100% 缩放">
              {zoomPct}% ↺
            </button>
          )}
          <div className="app-no-drag flex">
            <button className="winbtn" onClick={() => window.iguard.winMinimize()} title="最小化" aria-label="最小化">
              <Minus className="!w-3.5 !h-3.5" />
            </button>
            <button className="winbtn" onClick={() => window.iguard.winToggleMaximize()} title={isMaximized ? '向下还原' : '最大化'} aria-label={isMaximized ? '向下还原' : '最大化'}>
              {isMaximized ? <Copy className="!w-3 !h-3" /> : <Square className="!w-3 !h-3" />}
            </button>
            <button className="winbtn close" onClick={() => window.iguard.winClose()} title={resident ? '关闭窗口，iGuard 留在托盘' : '关闭并彻底退出'} aria-label="关闭">
              <X className="!w-4 !h-4" />
            </button>
          </div>
        </header>

        {(
          <header className="head">
            <div className="head-in">
            <h1>{PAGE_LABEL[page]}</h1>
            {page === 'rollback' && (
              <button className="btn" onClick={() => window.iguard.openSnapshotsDir()}>
                <FolderOpen />
                打开备份文件夹
              </button>
            )}
            {inTools && (
              <button className="btn" onClick={() => setPage('toolbox')}>
                <ChevronLeft />
                返回{PAGE_LABEL.toolbox}
              </button>
            )}
            </div>
          </header>
        )}

        <main key={page} className="view enter">
          {inTools && !report && (
            <div className="flex flex-col items-center justify-center gap-3 text-center h-full" role="status">
              <p className="text-base">{scanFailed ? '没能读到电脑的状态' : '正在读取电脑状态，约 10 秒…'}</p>
              {scanFailed && (
                <button onClick={() => runScan()} className="btn">
                  再试一次
                </button>
              )}
            </div>
          )}
          {page === 'overview' && (
            <HomePage
              report={checked ? report : null}
              scanning={checked && scanning}
              failed={checked && scanFailed}
              busy={scanning}
              lastSeen={lastSeen}
              effect={effect}
              run={run}
              snapshots={snapshots}
              undoing={rollingBackId !== null}
              choices={choices}
              prefs={prefs}
              onTick={tick}
              onIgnore={(p) => ignore(p.programKey, p.name, true)}
              onCheck={startCheck}
              onCancel={finishRun}
              onExecute={executePlan}
              onUndo={undoRun}
              onDone={finishRun}
              onRestart={() => setRestartAsked(true)}
              onOpen={setPage}
            />
          )}
          {page === 'toolbox' && <ToolboxPage report={report} onOpen={setPage} />}
          {page === 'startup' && <StartupPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} onOpen={setPage} />}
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
          {page === 'clean' && <JunkPage onCleaned={() => report && void runScan(true)} />}
          {page === 'tuning' && <TuningPage report={report} selectedActions={selectedActions} onToggleAction={handleToggleAction} />}
          {page === 'rollback' && (
            <RollbackPage
              report={report}
              selectedActions={selectedActions}
              onToggleAction={handleToggleAction}
              turnedOff={turnedOff(snapshots, report, wantedOn(prefs))}
              onRecover={handleRecover}
              onKeep={keepOn}
              snapshots={snapshots}
              history={report?.history ?? []}
              rollingBackId={rollingBackId}
              onRollback={handleRollback}
              onResetHistory={handleResetHistory}
            />
          )}
        </main>

        {showQueue && (
          <div className="pbar" role="region" aria-label="待处理的改动">
            <div className="grow">
              <b>
                <span className="num">{actionList.length}</span> 项待处理
              </b>
              ，还没有改动 · {actionList.some((a) => a.requiresAdmin) ? ADMIN_ONE : ADMIN_NONE}
              <div className="names">{actionList.map((a) => a.title).join('；')}</div>
            </div>
            <button className="btn" onClick={() => setSelectedActions(new Map())}>
              清空
            </button>
            <button className="btn pri" onClick={() => setDiffModalOpen(true)} disabled={Boolean(run && !run.result)}>
              查看更改并处理
              <ArrowRight />
            </button>
          </div>
        )}
      </div>

      {toast && (
        <div key={toast.id} className="toast" role={toast.kind === 'error' ? 'alert' : 'status'}>
          {toast.kind === 'success' ? <CheckCircle2 className="mt-0.5" /> : <AlertCircle className="mt-0.5" />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100 cursor-pointer mt-0.5" aria-label="关闭提示">
            <X />
          </button>
        </div>
      )}

      {diffModalOpen && <DiffConfirmModal actions={actionList} executing={executing} onCancel={() => setDiffModalOpen(false)} onConfirm={handleConfirmExecute} />}
      {cleanAsked && (
        <ConfirmDialog
          title="清理临时文件和崩溃记录？"
          text="删掉的文件不能找回。"
          confirm="清理"
          onCancel={() => setCleanAsked(false)}
          onConfirm={() => {
            setCleanAsked(false);
            handleDailyClean();
          }}
        />
      )}
      {restartAsked && (
        <ConfirmDialog title="现在重启电脑？" text="请先保存正在编辑的文件。点「重启」后 5 秒开始重启。" confirm="重启" onCancel={() => setRestartAsked(false)} onConfirm={restart} />
      )}
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
      <SideSplitter />
    </div>
  );
}
