import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { AlertCircle, CheckCircle2, Copy, Download, Minus, Pause, Search, Square, X } from 'lucide-react';
import type { BootEffect, ActionItem, FocusState, MemoryRow, SnapshotRecord, SystemScanReport, UserConfig } from '../electron/engine/types';
import { isConfirmationCancelled } from '../electron/engine/confirmation';
import { HomePage, type Run } from './pages/HomePage';
import { ServicesPage } from './pages/ServicesPage';
import { JunkPage, JunkStrip, junkChanged } from './pages/JunkPage';
import { TuningPage } from './pages/TuningPage';
import { RollbackPage } from './pages/RollbackPage';
import { StartupPage } from './pages/StartupPage';
import { SettingsPage } from './pages/SettingsPage';
import { CommandPalette, CommandEntry } from './components/CommandPalette';
import { useTheme, THEME_LABEL, THEME_ORDER } from './theme';
import { PAGES, PAGE_LABEL, TOOL_PAGES, ADMIN_ONE, ADMIN_NONE, type PageId } from './lib/labels';
import { bootPrograms, diagnose, ignoredKeys, keyOf, keysOfProgram, outcomeOf, planOf, wantedOn, NO_PREFS, type Choices, type PlanProgram, type Prefs } from './lib/diagnose';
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
  /** A ref, so commands built earlier still see that a run is in progress. */
  const working = useRef(false);
  /** State as well, so effects which waited for work re-run when it ends. */
  const [workingState, setWorkingState] = useState(false);
  const setWorking = useCallback((active: boolean) => {
    working.current = active;
    setWorkingState(active);
  }, []);
  /** Checks under way, read by commands that were built before the latest render. */
  const checking = useRef(0);
  const [report, setReport] = useState<SystemScanReport | null>(null);
  const [config, setConfig] = useState<UserConfig | null>(null);
  const configRef = useRef<UserConfig | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const scanQueue = useRef<Promise<void>>(Promise.resolve());
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [scanning, setScanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  // Queued changes are made, the new check is not in yet: the list stays as chosen, so nothing jumps back.
  const [settling, setSettling] = useState(false);
  const [junkBusy, setJunkBusy] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [selectedActions, setSelectedActions] = useState<Map<string, ActionItem>>(new Map());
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

  // Configuration reads and writes share one queue. In particular, a scan must not publish a config
  // read that started before a setting save which finished while the scan was running.
  const enqueueConfig = <T,>(task: () => Promise<T>): Promise<T> => {
    const next = saveQueue.current.then(task);
    saveQueue.current = next.then(() => undefined, () => undefined);
    return next;
  };

  // Success messages fade after a few seconds; errors stay until dismissed.
  useEffect(() => {
    if (!toast || toast.kind !== 'success') return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const refreshSnapshots = useCallback(async () => {
    try {
      setSnapshots(await window.iguard.listSnapshots());
    } catch {
      // ignore
    }
  }, []);

  // keepQueue: a re-read after cleaning must not throw away what is waiting to be done.
  const runScan = useCallback((keepQueue?: boolean): Promise<SystemScanReport | null> => {
    checking.current += 1;
    setScanning(true);
    const task = scanQueue.current.then(async () => {
      await saveQueue.current;
      checkBegan();
      setScanFailed(false);
      try {
        const [scanRes, snapRes] = await Promise.all([window.iguard.scan(), window.iguard.listSnapshots()]);
        const cfgRes = await enqueueConfig(() => window.iguard.getConfig());
        setReport(scanRes);
        // An incomplete inventory must not overwrite the last good "what was suggested" snapshot.
        if (scanRes.startupRead !== false) {
          setLastSeen(saveLastSeen(bootPrograms(scanRes), diagnose(scanRes, prefsOf(cfgRes)).headline, suggestedNames(scanRes, prefsOf(cfgRes))));
        }
        configRef.current = cfgRes;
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
        setScanning(checking.current > 0);
      }
    });
    scanQueue.current = task.then(() => undefined, () => undefined);
    return task;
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
          if (gone || effectOff.current) return;
          if (!e) {
            setEffect(null);
            return;
          }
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
    enqueueConfig(() => window.iguard.getConfig())
      .then((cfg) => {
        configRef.current = cfg;
        setConfig(cfg);
      })
      .catch(() => {});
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
    if (needsReport && !report && !scanning && !scanFailed && checking.current === 0 && !workingState && !junkBusy) runScan();
  }, [needsReport, report, scanning, scanFailed, runScan, junkBusy, workingState]);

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
      if ((p === 'services' || p === 'startup') && checking.current === 0 && !working.current && !junkBusy) runScan(true);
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
    if (working.current || checking.current > 0 || junkBusy) return;
    setWorking(true);
    try {
      const res = await window.iguard.dailyClean();
      showToast(res.success ? 'success' : 'error', res.message);
      // Only to refresh a check already on screen; cleaning is no reason to start one.
      // The two scans share the main-process lock, so await them sequentially.
      if (report) await runScan(true);
      await junkChanged();
    } catch (e) {
      if (!isConfirmationCancelled(e)) showToast('error', `清理失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWorking(false);
    }
  }, [report, runScan, showToast, junkBusy, setWorking]);

  const handleToggleAction = (action: ActionItem) => {
    // The queue is cleared by the scan after a run, so it must not change while one is in flight.
    if (settling || executing || working.current || checking.current > 0) return;
    setSelectedActions((prev) => {
      const next = new Map(prev);
      if (next.has(action.id)) next.delete(action.id);
      else next.set(action.id, action);
      return next;
    });
  };

  const handleConfirmExecute = async () => {
    if (working.current || checking.current > 0 || junkBusy) return;
    const list = Array.from(selectedActions.values());
    if (list.length === 0) return;
    setWorking(true);
    setExecuting(true);
    try {
      const res = await window.iguard.execute(list);
      dropEffect();
      setToast(null);
      // The attempt is over even when it changed nothing or only partly succeeded. Do not leave it
      // queued for a second execution, including when a later config write fails.
      setSelectedActions(new Map());
      const changed = res.changed ?? Boolean(res.snapshotId);
      if (!res.success) {
        const rest = res.uacCancelled && changed ? '其余不需要管理员权限的项目已处理完成。' : '';
        showToast('error', `${res.error || '处理未完成。'}${rest}`);
      }
      if (changed) {
        setSettling(true);
        // Switching a program off takes back an earlier wish to keep it, under every key it is known by.
        const offIds = new Set(list.filter((a) => a.kind === 'set_startup' && a.payload.enable !== true).map((a) => a.payload.startupId));
        const offKeys = (report?.startup ?? []).filter((s) => offIds.has(s.id)).flatMap((s) => (report ? keysOfProgram(report, keyOf(s)) : [keyOf(s)]));
        if (offKeys.some((k) => prefs.kept.has(k))) {
          await enqueueConfig(async () => {
            const next = await window.iguard.keepPrograms(offKeys, false);
            configRef.current = next;
            setConfig(next);
            setPrefs(prefsOf(next));
          });
        }
      }
      // Even a failed call can have changed something before an error. Always read the real state;
      // the queue was already cleared so a completed attempt cannot be applied twice.
      await runScan(true);
      if (res.success && changed) showToast('success', `已应用 ${list.length} 项更改，可在“${PAGE_LABEL.rollback}”中撤销。`);
      else if (res.success) showToast('success', '处理完成，无需再次应用。');
    } catch (e) {
      if (isConfirmationCancelled(e)) return;
      dropEffect();
      setToast(null);
      setSelectedActions(new Map());
      showToast('error', `处理出错：${e instanceof Error ? e.message : String(e)}`);
      // The attempt may have changed something even when the call failed: show the real state.
      await runScan(true);
    } finally {
      setWorking(false);
      setSettling(false);
      setExecuting(false);
    }
  };

  const handleRollback = async (snapshotId: string, actionIds?: string[]) => {
    if (working.current || checking.current > 0 || junkBusy) return false;
    setWorking(true);
    setRollingBackId(snapshotId);
    try {
      const res = await window.iguard.rollback(snapshotId, actionIds);
      dropEffect();
      if (res.success) showToast('success', '已撤销所选更改，正在重新体检…');
      else showToast('error', res.error || '撤销失败');
      // Per-user switches are restored before the administrator prompt, so refresh either way.
      await runScan(true);
      return res.success;
    } catch (e) {
      if (isConfirmationCancelled(e)) return false;
      dropEffect();
      showToast('error', `无法确认恢复结果，请在更改记录中核对后重试：${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      await refreshSnapshots();
      setRollingBackId(null);
      setWorking(false);
    }
  };

  /** Turns back on everything that was switched off for one program, newest change first. */
  const handleRecover = async (entry: TurnedOff) => {
    if (working.current || checking.current > 0 || junkBusy || entry.refs.length === 0) return;
    setWorking(true);
    setRollingBackId(entry.refs[0].snapshotId);
    let cancelled = false;
    try {
      const results = await window.iguard.rollbackMany(entry.refs);
      dropEffect();
      for (let i = 0; i < results.length; i++) {
        const res = results[i];
        if (!res.success) {
          showToast('error', res.error || `“${entry.name}”恢复失败`);
          break;
        }
        if (i === results.length - 1) showToast('success', `已恢复“${entry.name}”。如需立即使用，请手动打开。`);
      }
      await runScan(true);
    } catch (e) {
      if (isConfirmationCancelled(e)) {
        cancelled = true;
        return;
      }
      dropEffect();
      showToast('error', `无法确认恢复结果，请在更改记录中核对后重试：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!cancelled) await refreshSnapshots();
      setRollingBackId(null);
      setWorking(false);
    }
  };

  const startCheck = () => {
    if (working.current || junkBusy) return;
    setRun(null);
    setChoices({});
    setChecked(true);
    setScanFailed(false);
    // A check the user stopped watching is still running; wait for that one instead of starting another.
    if (checking.current === 0) runScan();
  };

  /** The home page's one button: carry out the ticked plan, check again, show what changed. */
  const executePlan = async () => {
    if (!report || run || executing || working.current || checking.current > 0 || junkBusy) return;
    const d = diagnose(report, prefs);
    const plan = planOf(d, choices);
    if (plan.actions.length === 0) return;
    const started: Run = { before: report, groups: plan.groups, step: 'backup' };
    setWorking(true);
    setRun(started);
    setExecuting(true);
    const off = window.iguard.onExecStep((step) => setRun((r) => (r ? { ...r, step } : r)));
    let result: NonNullable<Run['result']>;
    let mayHaveChanged = false;
    let cancelled = false;
    try {
      const res = await window.iguard.execute(plan.actions);
      dropEffect();
      mayHaveChanged = res.success || Boolean(res.snapshotId) || res.changed === true;
      result = {
        snapshotId: res.snapshotId,
        error: res.success
          ? undefined
          : res.uacCancelled
            ? '未获得管理员授权，需要管理员权限的项目未处理。请重新体检后再试。'
            : res.error || '部分项目处理失败。'
      };
    } catch (e) {
      if (isConfirmationCancelled(e)) {
        cancelled = true;
        setRun(null);
        setWorking(false);
        setExecuting(false);
        return;
      }
      dropEffect();
      result = { error: `处理出错：${e instanceof Error ? e.message : String(e)}` };
    } finally {
      off();
      if (!cancelled) setSelectedActions(new Map());
    }
    setRun((r) => (r ? { ...r, step: 'done' } : r));
    const after = await runScan();
    try {
      if (!after) {
        // Without a second check there is nothing honest to compare.
        setRun(null);
        setChecked(false);
        showToast('error', mayHaveChanged ? '处理可能已更改，但重新体检失败。请在“更改记录”中核对。' : '处理未完成，且重新体检失败。请重试。');
        return;
      }
      // The main process takes a fresh report and decides which changes did not take.
      if (result.snapshotId) {
        try {
          const updated = await window.iguard.markFailed(result.snapshotId);
          if (!updated) showToast('error', '无法完成复核或更新更改记录，原记录已保留。');
        } catch (e) {
          showToast('error', `无法复核更改记录：${e instanceof Error ? e.message : String(e)}`);
        }
        await refreshSnapshots();
      }
      setRun((r) => (r ? { ...r, result } : r));
    } finally {
      setWorking(false);
      setExecuting(false);
    }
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
    if (working.current || checking.current > 0 || junkBusy || executing) return;
    setWorking(true);
    setExecuting(true);
    try {
      if (!(await window.iguard.restart())) showToast('error', '重启失败，请手动重启电脑。');
    } catch (e) {
      if (!isConfirmationCancelled(e)) showToast('error', `重启失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWorking(false);
      setExecuting(false);
    }
  };

  const tick = (programs: PlanProgram[], on: boolean) => {
    setChoices((prev) => ({ ...prev, ...Object.fromEntries(programs.map((p) => [p.id, on])) }));
    const keys = on ? programs.flatMap((p) => p.keys ?? [p.programKey]) : programs.map((p) => p.programKey);
    void enqueueConfig(async () => {
      const next = await window.iguard.keepPrograms(keys, !on);
      configRef.current = next;
      setConfig(next);
      setPrefs(prefsOf(next));
    }).catch(() => {});
  };

  /** Something switched off before is on again and may stay on. */
  const keepOn = async (entry: TurnedOff) => {
    if (!entry.backOn) return;
    try {
      const next = await enqueueConfig(() => window.iguard.keepPrograms([keyOf(entry.backOn!)], true));
      configRef.current = next;
      setConfig(next);
      setPrefs(prefsOf(next));
      showToast('success', `“${entry.name}”将保持开机启动，不再提示`);
    } catch (e) {
      showToast('error', `保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const ignore = async (keys: string[], name: string, on: boolean) => {
    try {
      const next = await enqueueConfig(async () => {
        let current = configRef.current;
        for (const key of keys) {
          current = await window.iguard.ignoreProgram(key, name, on);
          configRef.current = current;
          setConfig(current);
          // A later alias can fail; do not leave prefs describing a different config.
          setPrefs(prefsOf(current));
        }
        return current;
      });
      if (next) setPrefs((prev) => ({ ...prev, ignored: new Set(next.ignored.map((i) => i.key)) }));
      showToast('success', on ? `体检将不再建议“${name}”，可在设置中恢复` : `已恢复对“${name}”的建议`);
    } catch (e) {
      showToast('error', `保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const installUpdate = async () => {
    if (working.current || checking.current > 0 || junkBusy || executing) return;
    setWorking(true);
    setExecuting(true);
    try {
      if (!(await window.iguard.updateInstall())) showToast('error', '暂时无法安装，请等待当前操作完成后重试');
    } catch (e) {
      if (!isConfirmationCancelled(e)) showToast('error', `安装更新失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWorking(false);
      setExecuting(false);
    }
  };

  const checkUpdate = async () => {
    try {
      await window.iguard.updateCheck();
    } catch (e) {
      showToast('error', `检查更新失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveSettings = async (patch: Partial<UserConfig> | ((current: UserConfig) => Partial<UserConfig>)): Promise<boolean> => {
    if (!configRef.current) return false;
    if (working.current || checking.current > 0 || junkBusy) {
      showToast('error', '请等待当前操作完成后再保存设置。');
      return false;
    }
    const task = enqueueConfig(async () => {
      const latest = configRef.current;
      if (!latest) return;
      const nextPatch = typeof patch === 'function' ? patch(latest) : patch;
      const saved = await window.iguard.saveConfig({ ...latest, ...nextPatch });
      configRef.current = saved;
      setConfig(saved);
      setPrefs(prefsOf(saved));
    });
    try {
      await task;
      return true;
    } catch (e) {
      if (isConfirmationCancelled(e)) return false;
      showToast('error', `设置保存失败：${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };

  const handleUpdateWhitelist = async (update: (current: string[]) => string[]) => {
    if (!configRef.current) return;
    if (!(await saveSettings((current) => ({ whitelistProcesses: update(current.whitelistProcesses) })))) return;
    showToast('success', '白名单已更新，正在重新体检…');
    if (!junkBusy) await runScan();
  };

  const handleToggleFocus = (name: string) => {
    void saveSettings((current) => ({
      focusList: current.focusList.includes(name) ? current.focusList.filter((n) => n !== name) : [...current.focusList, name]
    }));
  };

  const handleFocusStart = async () => {
    if (working.current || checking.current > 0 || junkBusy || executing) return;
    setWorking(true);
    setExecuting(true);
    try {
      await saveQueue.current.catch(() => {});
      const state = await window.iguard.focusStart(configRef.current?.focusList ?? []);
      setFocus(state);
      if (!state.active) showToast('error', state.error || '专注名单中的程序均未运行');
      else if (state.error) showToast('error', `专注模式已开始，但${state.error}`);
      else showToast('success', `专注模式已开始，暂停了 ${state.paused.length} 个进程`);
    } catch (e) {
      if (!isConfirmationCancelled(e)) showToast('error', `专注模式启动失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWorking(false);
      setExecuting(false);
    }
  };

  const handleFocusStop = async () => {
    if (working.current || checking.current > 0 || junkBusy || executing) return;
    setWorking(true);
    setExecuting(true);
    try {
      const state = await window.iguard.focusStop();
      setFocus(state);
      if (state.active) showToast('error', state.error || '结束专注模式失败，程序仍保持暂停。');
      else showToast('success', '专注模式已结束，程序已恢复');
    } catch (e) {
      if (!isConfirmationCancelled(e)) showToast('error', `结束专注模式失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWorking(false);
      setExecuting(false);
    }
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
        run: () => void handleDailyClean()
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
        run: () => void window.iguard.openSnapshotsDir().catch(() => {})
      },
      {
        id: 'cmd_quit',
        label: '退出 iSweep',
        hint: '后台守护将同时停止',
        keywords: 'quit exit close 退出 关闭',
        category: '系统',
        icon: 'quit',
        run: () => void window.iguard.quit().catch(() => {})
      }
    ],
    [runScan, setThemePref, handleDailyClean]
  );

  const actionList = Array.from(selectedActions.values());
  const resident = Boolean(config?.guardEnabled) || focus.active;
  // The full bar is the home page's; elsewhere one line leaves the room to the list.
  const slim = page !== 'overview';
  // Pages that have nothing to do with memory go without it.
  const barred = page === 'overview' || page === 'startup' || page === 'services';
  const showQueue = (inTools || page === 'rollback') && actionList.length > 0;
  const queueBusy = working.current || checking.current > 0 || executing || rollingBackId !== null || junkBusy;

  // What the memory bar marks as going or possible depends on what this page lets the person choose.
  const slices = useMemo(() => {
    let split: Split | null = null;
    if (!report) split = splitBySeen(memory, lastSeen?.suggested ?? []);
    else if (page !== 'overview') split = splitByQueue(report, prefs, Array.from(selectedActions.values()));
    else if (run?.result) {
      const outcome = outcomeOf(run.groups, run.before, report);
      split = splitAfterRun(report, prefs, outcome.off, outcome.offStartupIds);
    }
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
        <div className="titlebar" onDoubleClick={() => void window.iguard.winToggleMaximize().catch(() => {})}>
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
            <button onClick={() => void window.iguard.setZoom(100).catch(() => {})} className="tool num app-no-drag" title="点击或按 Ctrl+0 恢复为 100%">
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
            <button className="tool upd app-no-drag" onClick={installUpdate} disabled={executing || rollingBackId !== null || scanning || junkBusy} title={`新版本 ${update.version} 已下载完成`}>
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
            <button className="winbtn" onClick={() => void window.iguard.winMinimize().catch(() => {})} title="最小化" aria-label="最小化">
              <Minus />
            </button>
            <button className="winbtn" onClick={() => void window.iguard.winToggleMaximize().catch(() => {})} title={isMaximized ? '向下还原' : '最大化'} aria-label={isMaximized ? '向下还原' : '最大化'}>
              {isMaximized ? <Copy /> : <Square />}
            </button>
            <button className="winbtn close" onClick={() => void window.iguard.winClose().catch(() => {})} title={resident ? '关闭窗口，iSweep 继续在托盘运行' : '关闭并退出'} aria-label="关闭">
              <X />
            </button>
          </div>
        </div>
        {page === 'clean' ? <JunkStrip /> : barred && <Strip title="内存" slim={slim} note={facts ? `${slim ? slimNote : ''}共 ${Math.round(facts.totalRamGb)} GB` : ''} slices={slices} />}
      </header>

      <Settling.Provider value={settling}>
      <main key={page} className="view enter">
        {inTools && !report && (scanFailed ? <NotRead onRetry={() => { if (!junkBusy && !working.current && checking.current === 0) void runScan(); }} /> : <Reading title="正在读取系统状态" />)}
        {page === 'overview' && (
          <HomePage
            report={checked ? report : null}
            scanning={checked && scanning}
            failed={checked && scanFailed}
            busy={scanning || junkBusy || executing || rollingBackId !== null}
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
            onRestart={() => void restart()}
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
            onCheckUpdate={checkUpdate}
            onInstallUpdate={installUpdate}
            onUnignore={(key, name) => ignore(report ? ignoredKeys(report, prefs, key) : [key], name, false)}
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
            onToggleFocus={handleToggleFocus}
          />
        )}
        {page === 'clean' && (
          <JunkPage
            busy={queueBusy}
            onBusyChange={setJunkBusy}
            onCleaned={async () => {
              if (!working.current && checking.current === 0) await runScan(true);
              await junkChanged();
            }}
          />
        )}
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
              <button className="btn" onClick={() => setSelectedActions(new Map())} disabled={queueBusy}>
                取消
              </button>
              <button className="btn pri" onClick={() => void handleConfirmExecute()} disabled={queueBusy || Boolean(run && !run.result)}>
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

      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
