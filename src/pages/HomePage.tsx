import React, { useLayoutEffect, useState } from 'react';
import { Activity, Check, HardDrive, Info, Power, RefreshCw, RotateCcw, ScanSearch, TriangleAlert, Undo2, X, Zap } from 'lucide-react';
import type { BootEffect, ExecStep, MemoryRow, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { bootPrograms, diagnose, isTicked, outcomeOf, planOf, wantedOn, type Advice, type Choices, type Diagnosis, type PlanGroup, type PlanKind, type PlanProgram, type Prefs } from '../lib/diagnose';
import type { LastSeen, SeenProgram } from '../lib/lastSeen';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { aboutWhen, ifItStops, type Stop } from '../lib/text';
import { turnedOff } from '../lib/turnedOff';
import { toTune } from './TuningPage';
import { Head, Reading, uptimeText, useQuickFacts } from '../components/Head';
import { Row, Section, SMALL_MB, StateIcon, Tick, fmtMb, memBar } from '../components/ui';

/** What was done, kept so the result screen can compare and undo. */
export interface Run {
  before: SystemScanReport;
  groups: PlanGroup[];
  step: ExecStep;
  /** Set once the work and the second check are finished. */
  result?: { snapshotId?: string; error?: string };
}

interface Props {
  report: SystemScanReport | null;
  scanning: boolean;
  failed: boolean;
  /** A check is still running, perhaps one the user stopped watching. */
  busy: boolean;
  lastSeen: LastSeen | null;
  /** Shown once, the first time the window is open after signing in again. */
  effect: BootEffect | 'soon' | null;
  /** What programs hold right now, read once when iGuard opens. */
  memory: MemoryRow[];
  run: Run | null;
  snapshots: SnapshotRecord[];
  undoing: boolean;
  choices: Choices;
  prefs: Prefs;
  onTick: (programs: PlanProgram[], on: boolean) => void;
  onIgnore: (program: PlanProgram) => void;
  onCheck: () => void;
  onCancel: () => void;
  onExecute: () => void;
  onUndo: (snapshotId: string) => void;
  onDone: () => void;
  onRestart: () => void;
  onOpen: (page: 'services' | 'startup' | 'clean' | 'rollback' | 'tuning') => void;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
/** Longer lists than this belong on their own page. */
const MOST = 12;
const totalMb = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);

/** As many rows as fit, so the home page opens without a scroll bar whatever the window, the zoom and the text above. */
function useRoom(): number {
  // A new object each time, so that starting over is measured again even when the number is the same.
  const [room, setRoom] = useState({ rows: MOST });
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>('main');
    const over = view ? view.scrollHeight - view.clientHeight : 0;
    if (over > 0 && room.rows > 0) setRoom({ rows: Math.max(0, room.rows - Math.ceil(over / 44)) });
  });
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>('main');
    if (!view) return;
    let size = '';
    const watch = new ResizeObserver(() => {
      const now = `${view.offsetWidth}x${view.offsetHeight}`;
      if (size && now !== size) setRoom({ rows: MOST });
      size = now;
    });
    watch.observe(view);
    return () => watch.disconnect();
  }, []);
  return room.rows;
}

/** Programs that start with the computer, biggest first; the ones that held nothing are only counted. */
const BootList: React.FC<{ programs: SeenProgram[]; seen?: boolean; note?: string; max: number; onOpen: Props['onOpen'] }> = ({ programs, seen, note, max, onOpen }) => {
  const holding = programs.filter((p) => p.mb >= 1);
  // No room for even two rows: something else on the page matters more.
  if (max < 2) return null;
  const shown = holding.filter((p) => p.mb >= SMALL_MB).slice(0, max);
  const small = holding.length - shown.length;
  // On a small window the list is cut short, and what is left out need not be small.
  const low = holding.filter((p) => p.mb >= SMALL_MB).length === shown.length ? '占用较低' : '';
  const still = programs.length - holding.length;
  const rest = [small > 0 && `${shown.length > 0 ? '另有 ' : ''}${small} 个${low}`, still > 0 && `${small > 0 || shown.length === 0 ? '' : '另有 '}${still} 个${seen ? '当时' : ''}未占用内存`].filter(Boolean).join('，');
  const foot = [rest && `${rest}。`, note].filter(Boolean).join('');
  return (
    <Section
      title="开机启动程序"
      note={`${programs.length} 个${holding.length > 0 ? `，${seen ? '上次体检时' : '当前'}共占用 ${fmtMb(totalMb(holding))} 内存` : ''}`}
      right={
        <button className="btn" onClick={() => onOpen('startup')}>
          管理启动项
        </button>
      }
      after={foot && <p className="foot">{foot}</p>}
    >
      {shown.map((p) => (
        <Row key={p.key} name={p.name} sub={p.about && ifItStops(p.about, '关闭自启后')} bar={memBar(p.mb, shown[0].mb)} value={fmtMb(p.mb)} />
      ))}
    </Section>
  );
};

/** What the last changes came to, a row for each figure that was measured, and what did not hold. */
function effectRows(effect: BootEffect | 'soon' | null): React.ReactNode[] {
  if (!effect) return [];
  if (effect === 'soon') return [<Row key="soon" name="开机 2 分钟后开始统计" icon={<StateIcon state="doing" />} />];
  const saved = effect.beforeMb - effect.nowMb;
  // A few MB either way is how memory always moves, not something that was saved.
  const real = saved >= Math.max(10, effect.beforeMb * 0.1);
  const same = !real && effect.beforeMb >= 1 && effect.nowMb >= 1;
  if (effect.startupOff === 0 && !real && effect.back.length === 0) return [];
  return [
    effect.startupOff > 0 && <Row key="off" name="开机启动程序减少" value={`${effect.startupOff} 个`} />,
    real && <Row key="mem" name="内存占用减少" sub={`已关闭的程序处理前占用 ${fmtMb(effect.beforeMb)}，${effect.nowMb >= 1 ? `当前占用 ${fmtMb(effect.nowMb)}` : '当前未占用内存'}`} value={fmtMb(saved)} />,
    same && <Row key="mem" name="内存占用无明显变化" sub={`已关闭的程序处理前占用 ${fmtMb(effect.beforeMb)}，当前占用 ${fmtMb(effect.nowMb)}`} />,
    effect.back.length > 0 && <Row key="back" wrap name={`${effect.back.join('、')} 已重新自动运行`} warn sub="可在更改记录中再次关闭" />
  ].filter(Boolean);
}

/** Before the first check there is no list of startup programs yet, but who holds the memory is already known. */
const Holding: React.FC<{ rows: MemoryRow[]; max: number }> = ({ rows, max }) => {
  const list = rows.filter((r) => !r.isSystem && r.memMb >= 1).sort((a, b) => b.memMb - a.memMb).slice(0, max);
  if (max < 2 || list.length < 2) return null;
  return (
    <Section title="内存占用最高的程序">
      {list.map((r) => (
        <Row key={r.name} name={r.label} bar={memBar(r.memMb, list[0].memMb)} value={fmtMb(r.memMb)} />
      ))}
    </Section>
  );
};

// 1. Before the check -----------------------------------------------------------
const Idle: React.FC<Props> = ({ snapshots, lastSeen, effect, memory, onCheck, onOpen }) => {
  const facts = useQuickFacts();
  // A change that did not take is not something that was done.
  const applied = (s: SnapshotRecord) => s.items.filter((i) => !i.restored && !i.failed);
  const last = snapshots.find((s) => !s.restored && applied(s).length > 0);
  const seen = lastSeen && lastSeen.programs.length > 0 ? lastSeen : null;
  const told = effectRows(effect);
  const room = useRoom();

  return (
    <>
      <Head
        title={lastSeen?.headline ? `上次体检：${lastSeen.headline}` : lastSeen ? `上次体检：${day(lastSeen.at)}` : last ? '没有体检记录' : '尚未体检'}
        sub={`${lastSeen?.headline ? `体检时间：${day(lastSeen.at)}。` : '体检仅读取系统状态，不做更改，约需 10 秒。'}${uptimeText(facts)}`}
        actions={
          <button className="btn pri big" onClick={onCheck}>
            <ScanSearch />
            开始体检
          </button>
        }
      />
      {told.length > 0 && (
        <Section
          title="处理效果"
          right={
            effect !== 'soon' && (
              <button className="btn" onClick={() => onOpen('rollback')}>
                更改记录
              </button>
            )
          }
        >
          {told}
        </Section>
      )}
      {seen ? <BootList seen max={room} programs={seen.programs} onOpen={onOpen} /> : <Holding rows={memory} max={room} />}
    </>
  );
};

const Failed: React.FC<Props> = ({ busy, lastSeen, onCheck, onCancel, onOpen }) => {
  const room = useRoom();
  return (
    <>
      <Head
        bad
        title="体检未完成"
        sub="系统未做任何更改。请重试，若仍失败，请重启电脑后再试。"
        actions={
          <>
            <button className="btn pri big" onClick={onCheck} disabled={busy}>
              <RefreshCw />
              重试
            </button>
            <button className="btn big" onClick={onCancel}>
              返回首页
            </button>
          </>
        }
      />
      {lastSeen && lastSeen.programs.length > 0 && <BootList seen max={room} programs={lastSeen.programs} onOpen={onOpen} />}
    </>
  );
};

// 2. The verdict ----------------------------------------------------------------
const GROUP_TEXT: Record<PlanKind, { title: string; note: string }> = {
  runaway: { title: '结束占用过高的程序', note: '未保存的内容会丢失' },
  background: { title: '禁止后台运行', note: '不卸载软件，可撤销' },
  startup: { title: '关闭开机启动', note: '不卸载软件，可撤销' }
};

const memLabel = (p: PlanProgram) => (p.memMb >= 1 ? fmtMb(p.memMb) : p.running ? '< 1 MB' : p.runningUnknown ? '' : <small>未运行</small>);

const Group: React.FC<{ group: PlanGroup; max: number; choices: Choices; onTick: Props['onTick']; onIgnore: Props['onIgnore'] }> = ({ group, max, choices, onTick, onIgnore }) => {
  const ticked = group.programs.filter((p) => isTicked(p, choices));
  const { title, note } = GROUP_TEXT[group.kind];
  const stop: Stop = group.kind === 'startup' ? '关闭自启后' : '禁用后';
  // The group box never ticks an optional program: those are chosen one by one, by name.
  const sure = group.programs.filter((p) => !p.optional);
  return (
    <Section
      title={title}
      note={note}
      tick={
        <Tick
          state={ticked.length === 0 ? false : ticked.length === group.programs.length ? true : 'mixed'}
          label={title}
          onClick={() => (ticked.length > 0 ? onTick(ticked, false) : onTick(sure, true))}
          disabled={ticked.length === 0 && sure.length === 0}
        />
      }
      right={group.kind === 'runaway' && <span className="tag bad">不可撤销</span>}
    >
      {group.programs.map((p) => {
        const on = isTicked(p, choices);
        // Why it is not ticked matters more than what it is; the maker is the last resort.
        const reason = p.optional || p.heavy ? p.note : undefined;
        return (
          <Row
            key={p.id}
            name={p.name}
            off={!on}
            tick={<Tick state={on} label={`勾选 ${p.name}`} onClick={() => onTick([p], !on)} />}
            sub={reason ?? (p.about ? ifItStops(p.about, stop) : p.note)}
            warn={Boolean(p.heavy) || group.kind === 'runaway'}
            bar={memBar(p.memMb, max)}
            value={memLabel(p)}
          >
            <p>{p.about ? aboutWhen(p.about, stop) : UNKNOWN_PROGRAM}</p>
            {p.actions[0] && <p>{p.actions[0].impactNote}</p>}
            <button className="btn" onClick={() => onIgnore(p)} aria-label={`不再建议 ${p.name}`}>
              不再建议
            </button>
          </Row>
        );
      })}
    </Section>
  );
};

const adviceIcon = (id: Advice['id']) => (id === 'space' || id === 'ssd' ? <HardDrive /> : <Info />);

/** Everything worth knowing besides the programs: alerts, things that came back on, advice. */
function noteRows(d: Diagnosis, report: SystemScanReport, { snapshots, prefs, onOpen }: Props): React.ReactNode[] {
  // The disk verdict already says what its alert says, and a full C drive has its own line below.
  const alerts = d.alerts.filter((a) => d.cause !== 'disk' && a.id !== 'low_space');
  const names = [...new Set(turnedOff(snapshots, report, wantedOn(prefs)).filter((e) => e.backOn).map((e) => e.name))];
  return [
    ...alerts.map((a) => <Row key={a.id} wrap name={a.title} sub={a.description} icon={<span className="ico badt"><TriangleAlert /></span>} />),
    names.length > 0 && (
      <Row
        key="back"
        wrap
        name={names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 个程序` : names.join('、')}
        sub="此前已关闭开机启动，现已重新开启"
        icon={<span className="ico warnt"><RotateCcw /></span>}
        control={
          <button className="btn" onClick={() => onOpen('rollback')}>
            查看
          </button>
        }
      />
    ),
    ...d.advice.map((a) => (
      <Row
        key={a.id}
        wrap
        name={a.text.replace(/。$/, '')}
        icon={<span className="ico">{adviceIcon(a.id)}</span>}
        control={
          a.button && (
            <button
              className="btn"
              onClick={() => {
                if (a.id === 'space') onOpen('clean');
                else window.iguard.openSettings(a.id === 'power' ? 'power' : 'animations');
              }}
            >
              {a.button}
            </button>
          )
        }
      />
    ))
  ].filter(Boolean);
}

/** The check reads these settings too, so what it found is said here and not only on their own page. */
const Tunable: React.FC<{ report: SystemScanReport; onOpen: Props['onOpen'] }> = ({ report, onOpen }) => {
  const open = toTune(report.tunings);
  if (open.length === 0) return null;
  return (
    <Section
      title="性能设置"
      note={`${open.length} 项建议调整：${open.map((t) => t.name).join('、')}`}
      right={
        <button className="btn" onClick={() => onOpen('tuning')} aria-label="查看性能设置">
          查看
        </button>
      }
    />
  );
};

const notes = (rows: React.ReactNode[]) =>
  rows.length > 0 && (
    <Section key="notes" title="其他提示">
      {rows}
    </Section>
  );

const Verdict: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, choices, prefs, onTick, onIgnore, onExecute, onCheck, onOpen } = props;
  const d = diagnose(report, prefs);
  const plan = planOf(d, choices);
  const listed = d.groups.flatMap((g) => g.programs);
  const boot = bootPrograms(report);
  const any = plan.actions.length > 0;
  const max = Math.max(1, ...listed.map((p) => p.memMb));
  const tunable = d.cause !== 'disk' && <Tunable report={report} onOpen={onOpen} />;
  const fewer = plan.startAfter < d.startCount ? `处理后开机启动 ${d.startCount} → ${plan.startAfter} 个。` : '';

  return (
    <>
      <Head
        bad={d.cause === 'disk'}
        title={d.headline}
        sub={any ? `${d.sub}${fewer}处理前自动备份。` : d.sub}
        actions={
          <>
            {listed.length > 0 ? (
              <button className="btn pri big" onClick={onExecute} disabled={!any}>
                <Zap />
                {any ? `处理已选 ${plan.count} 项` : '请先选择程序'}
              </button>
            ) : (
              // Nothing to tick: a failing drive needs no button here, full memory leads to who holds it.
              d.cause === 'memory' && (
                <button className="btn pri big" onClick={() => onOpen('services')}>
                  <Activity />
                  查看内存占用
                </button>
              )
            )}
            <button className="btn big" onClick={onCheck}>
              <RefreshCw />
              重新体检
            </button>
          </>
        }
      />
      {listed.length === 0 && boot.length > 0 && <BootList max={8} programs={boot} onOpen={onOpen} />}
      {d.groups.map((g) => (
        <Group key={g.kind} group={g} max={max} choices={choices} onTick={onTick} onIgnore={onIgnore} />
      ))}
      {notes(noteRows(d, report, props))}
      {tunable}
    </>
  );
};

// 5. Nothing to fix -------------------------------------------------------------
const Healthy: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, prefs, onCheck, onOpen } = props;
  const facts = useQuickFacts();
  const d = diagnose(report, prefs);
  const boot = bootPrograms(report);
  const extra = noteRows(d, report, props);
  const ignored = d.hiddenRunaway > 0 ? `${d.hiddenRunaway} 个占用过高的程序已设为“不再建议”。` : undefined;
  const room = useRoom();
  return (
    <>
      <Head
        title={d.headline}
        sub={`${d.sub}${uptimeText(facts)}`}
        actions={
          <button className="btn big" onClick={onCheck}>
            <RefreshCw />
            重新体检
          </button>
        }
      />
      <Tunable report={report} onOpen={onOpen} />
      {boot.length > 0 && <BootList max={room} programs={boot} note={ignored} onOpen={onOpen} />}
      <Section
        title="占用排行"
        note="按内存、处理器和磁盘占用排序"
        right={
          <button className="btn" onClick={() => onOpen('services')} aria-label="查看占用排行">
            查看
          </button>
        }
      />
      {notes(extra)}
    </>
  );
};

// 3. Working --------------------------------------------------------------------
const describe = (run: Run, admin: boolean): string => {
  const parts: string[] = [];
  for (const g of run.groups) {
    const n = g.programs.filter((p) => p.actions.some((a) => a.requiresAdmin === admin)).length;
    if (n === 0) continue;
    parts.push(g.kind === 'startup' ? `关闭 ${n} 个程序的开机启动` : g.kind === 'background' ? `禁止 ${n} 个程序后台运行` : `结束 ${n} 个程序`);
  }
  return parts.join('，');
};

const Working: React.FC<{ run: Run }> = ({ run }) => {
  const userText = describe(run, false);
  const adminText = describe(run, true);
  const steps: { id: ExecStep; title: string }[] = [
    { id: 'backup', title: '备份当前设置' },
    ...(userText ? [{ id: 'user' as ExecStep, title: userText }] : []),
    // Both halves can read the same, so say which one asks for permission.
    ...(adminText ? [{ id: 'admin' as ExecStep, title: userText ? `${adminText}（需要管理员权限）` : adminText }] : [])
  ];
  // With nothing to do unprompted, the "user" stage passes straight to the prompt.
  // "approved" is still the administrator step, only no longer waiting for an answer.
  const stage = run.step === 'approved' || (run.step === 'user' && !userText) ? 'admin' : run.step;
  const at = run.step === 'done' ? steps.length : Math.max(0, steps.findIndex((s) => s.id === stage));
  const current = steps[Math.min(at, steps.length - 1)];
  const asking = current.id === 'admin' && run.step !== 'done' && run.step !== 'approved';
  return (
    <>
      <Head
        title={run.step === 'done' ? '正在核对结果' : '正在处理，请勿关闭窗口'}
        sub={`已完成 ${at} / ${steps.length} 步，完成后自动复查，约需 30 秒。`}
        busy={at / steps.length}
      />
      <Section title="处理进度" status>
        {steps.map((s, i) => {
          const state = i < at ? 'done' : i === at ? 'doing' : 'todo';
          const waiting = asking && state === 'doing';
          return (
            <Row
              key={s.id}
              wrap
              name={s.title}
              icon={<StateIcon state={state} />}
              sub={waiting && '请在 Windows 用户账户控制窗口中选择“是”。程序名称为 Windows PowerShell，选择“否”将跳过此步骤。'}
              control={<span className="mut">{state === 'done' ? '已完成' : waiting ? '等待确认' : state === 'doing' ? '进行中' : '等待中'}</span>}
            />
          );
        })}
      </Section>
    </>
  );
};

// 4. Result ---------------------------------------------------------------------
const Result: React.FC<Props & { report: SystemScanReport; run: Run }> = ({ report, run, prefs, undoing, onUndo, onDone, onRestart, onOpen }) => {
  const before = diagnose(run.before, prefs);
  const after = diagnose(report, prefs);

  const { done, missed, off } = outcomeOf(run.groups, run.before, report);
  const switchedOff = done.filter((d) => d.kind === 'startup');
  const changed = done.length > 0;
  const error = run.result?.error;
  const snapshot = run.result?.snapshotId;
  // Programs switched off keep running until the restart, so this is what they hold now.
  // One in use will be opened again by hand, so it saves nothing.
  const saved = totalMb(bootPrograms(run.before).filter((p) => off.has(p.key) && !p.open));

  // Never "done" when nothing was: the title follows what the computer shows.
  const title = !changed ? '处理失败' : error || missed.length > 0 ? '部分处理成功' : '处理完成';
  const fewer = before.startCount === after.startCount ? '开机启动的更改' : `开机启动程序由 ${before.startCount} 个变为 ${after.startCount} 个，`;
  const note = !changed ? '系统设置未发生变化，原因见下方。' : switchedOff.length > 0 ? `${fewer}重启后生效。${saved >= 1 ? `预计释放 ${fmtMb(saved)} 内存。` : ''}` : '更改已生效。';
  const max = Math.max(1, ...done.map((d) => d.program.memMb));
  const undo = snapshot && changed && (
    <button className="btn" onClick={() => onOpen('rollback')}>
      恢复单个项目
    </button>
  );

  return (
    <>
      <Head
        status
        title={title}
        sub={
          <>
            {note}
            {error && <span className="block warnt">{error}</span>}
          </>
        }
        actions={
          <>
            <button className="btn pri big" onClick={onDone}>
              <Check />
              完成
            </button>
            {switchedOff.length > 0 && (
              <button className="btn big" onClick={onRestart}>
                <Power />
                立即重启
              </button>
            )}
            {snapshot && changed && (
              <button className="btn big" onClick={() => onUndo(snapshot)} disabled={undoing}>
                <Undo2 />
                {undoing ? '撤销中…' : '撤销本次处理'}
              </button>
            )}
          </>
        }
      />
      {missed.length > 0 && (
        <Section title={`处理失败 ${missed.length} 项`}>
          {missed.map(({ program: p, why }) => (
            <Row key={p.id} wrap name={p.name} sub={why} warn icon={<span className="ico warnt"><X aria-hidden="true" /></span>} />
          ))}
        </Section>
      )}
      {done.length > 0 && (
        <Section title={`处理成功 ${done.length} 项`} note="右侧为处理前的内存占用" right={undo}>
          {done.map(({ program: p, what }) => (
            <Row key={p.id} name={p.name} sub={what} icon={<span className="ico done"><Check aria-hidden="true" /></span>} bar={memBar(p.memMb, max)} value={memLabel(p)} />
          ))}
        </Section>
      )}
    </>
  );
};

const Checking: React.FC<{ onCancel: () => void }> = ({ onCancel }) => (
  <Reading
    title="正在体检"
    actions={
      <button className="btn big" onClick={onCancel}>
        <X />
        停止体检
      </button>
    }
  />
);

export const HomePage: React.FC<Props> = (props) => {
  const { report, scanning, failed, run } = props;
  if (run) return run.result && report && !scanning ? <Result {...props} report={report} run={run} /> : <Working run={run} />;
  if (scanning) return <Checking onCancel={props.onCancel} />;
  if (failed) return <Failed {...props} />;
  if (!report) return <Idle {...props} />;
  const d = diagnose(report, props.prefs);
  return d.groups.length === 0 && d.cause !== 'disk' && d.cause !== 'memory' ? <Healthy {...props} report={report} /> : <Verdict {...props} report={report} />;
};
