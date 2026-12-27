import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { AlertCircle, CheckCircle2, Copy, Download, Minus, Pause, Search, Square, X } from 'lucide-react';
import type { BootEffect, ActionItem, FocusState, MemoryRow, SnapshotRecord, SystemScanReport, UserConfig } from '../electron/engine/types';
import { HomePage, type Run } from './pages/HomePage';
import { ServicesPage } from './pages/ServicesPage';
import { JunkPage, JunkStrip, junkChanged } from './pages/JunkPage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { StartupPage } from './pages/StartupPage';
import { SettingsPage } from './pages/SettingsPage';
import { DiffConfirmModal } from './components/DiffConfirmModal';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { useTheme, THEME_LABEL, THEME_ORDER } from './theme';
import { PAGES, PAGE_LABEL, TOOL_PAGES, ADMIN_ONE, ADMIN_NONE, type PageId } from './lib/labels';
import { bootPrograms, diagnose, keyOf, outcomeOf, planOf, wantedOn, NO_PREFS, type Choices, type PlanProgram, type Prefs } from './lib/diagnose';
import { turnedOff, type TurnedOff } from './lib/turnedOff';
import type { UpdateState } from '../electron/engine/types';
import appIcon from './assets/icon.png';
import { readLastSeen, saveLastSeen } from './lib/lastSeen';
import { memorySlices, splitAfterRun, splitByQueue, splitBySeen, splitByTicks, suggestedNames, type Split } from './lib/memory';
import { NotRead, Reading, checkBegan, useQuickFacts } from './components/Head';
import { Strip } from './components/Strip';
import { Settling, StateIcon, fmtMb } from './components/ui';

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
  // Queued changes are made, the new check is not in yet: the list stays as chosen, so nothing jumps back.
  const [settling, setSettling] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [selectedActions, setSelectedActions] = useState<Map<string, ActionItem>>(new Map());
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [focus, setFocus] = useState<FocusState>({ active: false, paused: [] });
  const [isMaximized, setIsMaximized] = useState(false);
  /** Memory per program before the first check; a check brings newer figures. */
  const [memory, setMemory] = useState<MemoryRow[]>([]);
  const facts = useQuickFacts();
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

  // keepQueue: a re-read after cleaning must not throw away what is waiting to be done.
  const runScan = useCallback(async (keepQueue?: boolean): Promise<SystemScanReport | null> => {
    checking.current += 1;
    checkBegan();
    setScanning(true);
    setScanFailed(false);
    try {
      const [scanRes, cfgRes, snapRes] = await Promise.all([window.iguard.scan(), window.iguard.getConfig(), window.iguard.listSnapshots()]);
      setReport(scanRes);
      setLastSeen(saveLastSeen(bootPrograms(scanRes), diagnose(scanRes, prefsOf(cfgRes)).headline, suggestedNames(scanRes, prefsOf(cfgRes))));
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

  // Read again when the window comes back after a while; a check has newer figures of its own.
  const unread = !report;
  useEffect(() => {
    if (!unread) return;
    let at = 0;
    const read = () => {
      if (document.hidden || Date.now() - at < 60_000) return;
      at = Date.now();
      window.iguard.memoryNow().then(setMemory).catch(() => {});
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [unread]);

  // These pages and the before/after figures need a report, so read one when they are opened.
  const inTools = TOOL_PAGES.includes(page);
  const needsReport = inTools || page === 'rollback';
  useEffect(() => {
    if (needsReport && !report && !scanning && !scanFailed) runScan();
  }, [needsReport, report, scanning, scanFailed, runScan]);

  // Sync zoom & maximize state from Electron main process
  useEffect(() => {
    window.iguard.winIsMaximized().then(setIsMaximized).catch(() => {});
    const offZoom = window.iguard.onZoomChanged(setZoomPct);
    // The zoom is remembered between starts, and nothing is sent for it then.
    window.iguard.getZoom().then(setZoomPct).catch(() => {});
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
      if ((p === 'services' || p === 'startup') && checking.current === 0 && !working.current) runScan(true);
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
    if (settling) return;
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
    setToast(null);
    try {
      const res = await window.iguard.execute(list);
      setDiffModalOpen(false);
      // A cancelled prompt or one failed item can still leave other changes made; show the real state.
      const userLevel = list.some((a) => !a.requiresAdmin);
      const changed = res.success || (Boolean(res.snapshotId) && (!res.uacCancelled || userLevel));
      if (!res.success) {
        const rest = res.uacCancelled && userLevel ? '其余不需要管理员权限的项目已处理完成。' : '';
        showToast('error', `${res.error || '处理未完成。'}${rest}`);
      }
      if (changed) {
        setSettling(true);
        // Switching a program off takes back an earlier wish to keep it.
        const offIds = new Set(list.filter((a) => a.kind === 'set_startup' && a.payload.enable !== true).map((a) => a.payload.startupId));
        const offKeys = (report?.startup ?? []).filter((s) => offIds.has(s.id)).map(keyOf);
        if (offKeys.some((k) => prefs.kept.has(k))) await window.iguard.keepPrograms(offKeys, false).catch(() => {});
        const after = await runScan();
        // Without a new check the page would go on showing the old state as current.
        if (!after) setReport(null);
        if (res.success) showToast('success', `已应用 ${list.length} 项更改，可在“${PAGE_LABEL.rollback}”中撤销。`);
        setSelectedActions(new Map());
      }
    } catch (e) {
      setDiffModalOpen(false);
      showToast('error', `处理出错：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSettling(false);
      setExecuting(false);
    }
  };

  const handleRollback = async (snapshotId: string, actionIds?: string[]) => {
    dropEffect();
    setRollingBackId(snapshotId);
    try {
      const res = await window.iguard.rollback(snapshotId, actionIds);
      if (res.success) showToast('success', '已撤销所选更改，正在重新体检…');
      else showToast('error', res.error || '撤销失败');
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
          showToast('error', res.error || `“${entry.name}”恢复失败`);
          break;
        }
        if (ref === entry.refs[entry.refs.length - 1]) showToast('success', `已恢复“${entry.name}”。如需立即使用，请手动打开。`);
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
            ? '未获得管理员授权，需要管理员权限的项目未处理。请重新体检后再试。'
            : res.error || '部分项目处理失败。'
      };
    } catch (e) {
      result = { error: `处理出错：${e instanceof Error ? e.message : String(e)}` };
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
      showToast('error', '更改已应用，但重新体检失败。请在“更改记录”中核对。');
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

  // A check that found nothing is over once the person moves on; coming back to it hours later would show old figures as current.
  useEffect(() => {
    if (page === 'overview' || !checked || scanning || run || !report) return;
    if (diagnose(report, prefs).groups.length === 0) setChecked(false);
  }, [page, checked, scanning, run, report, prefs]);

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
      showToast('success', `“${entry.name}”将保持开机启动，不再提示`);
    } catch (e) {
      showToast('error', `保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const ignore = async (keys: string[], name: string, on: boolean) => {
    try {
      for (const key of keys) {
        const next = await window.iguard.ignoreProgram(key, name, on);
        setConfig(next);
        setPrefs((prev) => ({ ...prev, ignored: new Set(next.ignored.map((i) => i.key)) }));
      }
      showToast('success', on ? `体检将不再建议“${name}”，可在设置中恢复` : `已恢复对“${name}”的建议`);
    } catch (e) {
      showToast('error', `保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const installUpdate = async () => {
    if (!(await window.iguard.updateInstall())) showToast('error', '暂时无法安装，请等待当前操作完成后重试');
  };

  const saveSettings = async (patch: Partial<UserConfig>) => {
    if (!config) return;
    try {
      setConfig(await window.iguard.saveConfig({ ...config, ...patch }));
    } catch (e) {
      showToast('error', `设置保存失败：${e instanceof Error ? e.message : String(e)}`);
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
      showToast(state.active ? 'success' : 'error', state.active ? `专注模式已开始，暂停了 ${state.paused.length} 个进程` : '专注名单中的程序均未运行');
    } catch (e) {
      showToast('error', `专注模式启动失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleFocusStop = async () => {
    setFocus(await window.iguard.focusStop());
    showToast('success', '专注模式已结束，程序已恢复');
  };

  const commands = useMemo<CommandEntry[]>(
    () => [
      {
        id: 'cmd_daily',
        label: '清理临时文件',
        hint: '不清理缓存和回收站',
        keywords: 'clean temp daily 清理 日清 临时 垃圾',
        category: '快捷操作',
        icon: 'clean',
        run: () => setCleanAsked(true)
      },
      {
        id: 'cmd_scan',
        label: '重新体检',
        hint: '仅检查，不做更改',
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
        id: 'cmd_nav_clean',
        label: `前往：${PAGE_LABEL.clean}`,
        keywords: 'junk clean cache temp storage recycle 缓存 磁盘 空间 空间清理 清理空间 临时 垃圾 清理 回收站 安装包 大文件',
        category: '页面跳转',
        icon: 'trash',
        run: () => setPage('clean')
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
        id: 'cmd_nav_services',
        label: `前往：${PAGE_LABEL.services}`,
        keywords: 'services process adu asus onedrive ccleaner 进程 服务 封印 白名单 后台 后台程序 偷跑 占用',
        category: '页面跳转',
        icon: 'activity',
        run: () => setPage('services')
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
        label: '退出 iSweep',
        hint: '后台守护将同时停止',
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
  // The full bar is the home page's; elsewhere one line leaves the room to the list.
  const slim = page !== 'overview';
  // Pages that have nothing to do with memory go without it.
  const barred = page === 'overview' || page === 'startup' || page === 'services';
  const showQueue = (inTools || page === 'rollback') && actionList.length > 0;

  // What the memory bar marks as going or possible depends on what this page lets the person choose.
  const slices = useMemo(() => {
    let split: Split | null = null;
    if (!report) split = splitBySeen(memory, lastSeen?.suggested ?? []);
    else if (page !== 'overview') split = splitByQueue(report, prefs, Array.from(selectedActions.values()));
    else if (run?.result) split = splitAfterRun(report, prefs, outcomeOf(run.groups, run.before, report).off);
    else if (run) split = splitByTicks(run.before, prefs, choices);
    else split = checked ? splitByTicks(report, prefs, choices) : splitByQueue(report, prefs, []);
    return memorySlices(facts, report?.processes ?? memory, split);
  }, [report, page, run, checked, prefs, choices, selectedActions, facts, memory, lastSeen]);
  // The thin line has no labels, so what the to-do list saves is said next to it.
  const going = slices.find((s) => s.kind === 'cut');
  const slimNote = facts ? `${going ? `${going.name} ${fmtMb(going.mb)}，` : ''}可用 ${facts.freeRamGb.toFixed(1)} GB，` : '';

  return (
    <div className="app">
      <header className="top app-drag">
        <div className="titlebar" onDoubleClick={() => window.iguard.winToggleMaximize()}>
          <img src={appIcon} alt="" draggable={false} />
          <b>iSweep</b>
          <nav className="tabs" aria-label="主导航" onDoubleClick={(e) => e.stopPropagation()}>
            {PAGES.map((id) => (
              <button key={id} className="tab app-no-drag" onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}>
                {PAGE_LABEL[id]}
              </button>
            ))}
          </nav>
          {zoomPct !== 100 && (
            <button onClick={() => window.iguard.setZoom(100)} className="tool num app-no-drag" title="点击或按 Ctrl+0 恢复为 100%">
              {zoomPct}% ↺
            </button>
          )}
          {focus.active && (
            <button className="tool pause app-no-drag" onClick={() => setPage('services')} aria-label="专注中" title="专注模式已开启，点击查看">
              <Pause />
              <span>专注中</span>
            </button>
          )}
          {update?.status === 'ready' && (
            <button className="tool upd app-no-drag" onClick={installUpdate} disabled={executing || rollingBackId !== null} title={`新版本 ${update.version} 已下载完成`}>
              <Download />
              <span>{config?.autoUpdate === false ? '安装更新' : '重启更新'}</span>
            </button>
          )}
          <button className="tool find app-no-drag" onClick={() => setPaletteOpen(true)} title="搜索 (Ctrl K)" aria-label="搜索">
            <Search />
            <span>搜索</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="wins app-no-drag">
            <button className="winbtn" onClick={() => window.iguard.winMinimize()} title="最小化" aria-label="最小化">
              <Minus />
            </button>
            <button className="winbtn" onClick={() => window.iguard.winToggleMaximize()} title={isMaximized ? '向下还原' : '最大化'} aria-label={isMaximized ? '向下还原' : '最大化'}>
              {isMaximized ? <Copy /> : <Square />}
            </button>
            <button className="winbtn close" onClick={() => window.iguard.winClose()} title={resident ? '关闭窗口，iSweep 继续在托盘运行' : '关闭并退出'} aria-label="关闭">
              <X />
            </button>
          </div>
        </div>
        {page === 'clean' ? <JunkStrip /> : barred && <Strip title="内存" slim={slim} note={facts ? `${slim ? slimNote : ''}共 ${Math.round(facts.totalRamGb)} GB` : ''} slices={slices} />}
      </header>

      <Settling.Provider value={settling}>
      <main key={page} className="view enter">
        {inTools && !report && (scanFailed ? <NotRead onRetry={() => runScan()} /> : <Reading title="正在读取系统状态" />)}
        {page === 'overview' && (
          <HomePage
            report={checked ? report : null}
            scanning={checked && scanning}
            failed={checked && scanFailed}
            busy={scanning}
            lastSeen={lastSeen}
            effect={effect}
            memory={memory}
            run={run}
            snapshots={snapshots}
            undoing={rollingBackId !== null}
            choices={choices}
            prefs={prefs}
            onTick={tick}
            onIgnore={(p) => ignore([p.programKey], p.name, true)}
            onCheck={startCheck}
            onCancel={finishRun}
            onExecute={executePlan}
            onUndo={undoRun}
            onDone={finishRun}
            onRestart={() => setRestartAsked(true)}
            onOpen={setPage}
          />
        )}
        {page === 'startup' && <StartupPage report={report} prefs={prefs} selectedActions={selectedActions} onToggleAction={handleToggleAction} onUnignore={(keys, name) => ignore(keys, name, false)} onOpen={setPage} />}
        {page === 'settings' && (
          <SettingsPage
            config={config}
            onChange={saveSettings}
            theme={themePref}
            onTheme={setThemePref}
            update={update}
            onCheckUpdate={() => window.iguard.updateCheck()}
            onInstallUpdate={installUpdate}
            onUnignore={(key, name) => ignore([key], name, false)}
          />
        )}
        {page === 'services' && (
          <ServicesPage
            report={report}
            config={config}
            prefs={prefs}
            onUnignore={(keys, name) => ignore(keys, name, false)}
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
            rollingBackId={rollingBackId}
            onRollback={handleRollback}
          />
        )}
      </main>
      </Settling.Provider>

      {showQueue && (
        <div className="pbar" role="region" aria-label="待应用的更改">
          <div className="t">
            <b>{settling ? '处理完成，正在重新体检…' : `${actionList.length} 项更改待应用`}</b>
            <p className="cut" title={actionList.map((a) => a.title).join('；')}>
              {!settling && `${actionList.some((a) => a.requiresAdmin) ? ADMIN_ONE : ADMIN_NONE}。`}
              {actionList.map((a) => a.title).join('；')}
            </p>
          </div>
          {settling ? (
            <StateIcon state="doing" />
          ) : (
            <>
              <button className="btn" onClick={() => setSelectedActions(new Map())}>
                取消
              </button>
              <button className="btn pri" onClick={() => setDiffModalOpen(true)} disabled={Boolean(run && !run.result)}>
                应用更改
              </button>
            </>
          )}
        </div>
      )}

      {toast && (
        <div key={toast.id} className={`toast${showQueue ? ' up' : ''}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          {toast.kind === 'success' ? <CheckCircle2 /> : <AlertCircle />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100" aria-label="关闭提示">
            <X />
          </button>
        </div>
      )}

      {diffModalOpen && <DiffConfirmModal actions={actionList} executing={executing} onCancel={() => setDiffModalOpen(false)} onConfirm={handleConfirmExecute} />}
      {cleanAsked && (
        <ConfirmDialog
          title="清理临时文件和崩溃记录？"
          text="删除后无法恢复。"
          confirm="清理"
          onCancel={() => setCleanAsked(false)}
          onConfirm={() => {
            setCleanAsked(false);
            handleDailyClean();
          }}
        />
      )}
      {restartAsked && (
        <ConfirmDialog title="立即重启电脑？" text="请先保存正在编辑的文件。确认后将在 5 秒后重启。" confirm="重启" onCancel={() => setRestartAsked(false)} onConfirm={restart} />
      )}
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
