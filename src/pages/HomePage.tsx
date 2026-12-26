import React from 'react';
import { Activity, Check, HardDrive, Info, Power, RefreshCw, RotateCcw, ScanSearch, TriangleAlert, Undo2, X, Zap } from 'lucide-react';
import type { BootEffect, ExecStep, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { bootPrograms, diagnose, isTicked, outcomeOf, planOf, wantedOn, type Advice, type Choices, type Diagnosis, type PlanGroup, type PlanKind, type PlanProgram, type Prefs } from '../lib/diagnose';
import type { LastSeen, SeenProgram } from '../lib/lastSeen';
import { UNKNOWN_PROGRAM } from '../lib/labels';
import { whatItIs } from '../lib/text';
import { describeItems, turnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Reading, Top, memoryFigure, memoryGauge, sized, uptimeFigure, useQuickFacts, type Figure } from '../components/Top';
import { Cols, Row, Section, StateIcon, Tick, fmtMb } from '../components/ui';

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
  onOpen: (page: 'services' | 'startup' | 'clean' | 'rollback') => void;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
const totalMb = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);

/** The home page is about speed, so its small figures are memory, startup and time since the last restart. */
const bootFigure = (value: React.ReactNode, note: string): Figure => ({ label: '开机启动', value, unit: '个', note });

/** Programs that start with the computer, biggest first; the ones that held nothing are only counted. */
const BootList: React.FC<{ programs: SeenProgram[]; seen?: boolean; note?: string; onOpen: Props['onOpen'] }> = ({ programs, seen, note, onOpen }) => {
  useProgramIcons(programs.map((p) => p.iconPath || ''));
  const holding = programs.filter((p) => p.mb >= 1);
  const shown = holding.slice(0, 8);
  const small = holding.length - shown.length;
  const still = programs.length - holding.length;
  const rest = [small > 0 && `另外 ${small} 个占得更少`, still > 0 && `${small > 0 ? '' : '另外 '}${still} 个${seen ? '当时' : '现在'}没占内存`].filter(Boolean).join('，');
  const foot = [rest && `${rest}。`, note].filter(Boolean).join('');
  const half = Math.ceil(shown.length / 2);
  return (
    <Section
      title={`开机启动的 ${programs.length} 个程序`}
      note={holding.length > 0 ? `${seen ? '上次体检时' : '现在'}一共占 ${fmtMb(totalMb(holding))} 内存` : ''}
      two={shown.length}
      right={
        <button className="btn" onClick={() => onOpen('startup')}>
          自己挑要关的
        </button>
      }
      after={foot && <p className="foot">{foot}</p>}
    >
      {shown.map((p, i) => (
        <Row
          key={p.key}
          name={p.name}
          icon={<ProgramIcon name={p.name} path={p.iconPath} />}
          sub={p.about && whatItIs(p.about, p.name)}
          bar={p.mb / shown[0].mb}
          value={fmtMb(p.mb)}
          top={shown.length > 1 && i === half}
        />
      ))}
    </Section>
  );
};

/** What the last changes came to. Only figures that were measured, and what did not hold. */
function effectSection(effect: BootEffect | 'soon' | null, onOpen: Props['onOpen']): React.ReactNode {
  if (!effect) return null;
  if (effect === 'soon')
    return (
      <Section key="effect" title="重启后的效果">
        <Row name="开机满 2 分钟再统计" icon={<StateIcon state="doing" />} />
      </Section>
    );
  const saved = effect.beforeMb - effect.nowMb;
  // A few MB either way is how memory always moves, not something that was saved.
  const real = saved >= Math.max(10, effect.beforeMb * 0.1);
  const same = !real && effect.beforeMb >= 1 && effect.nowMb >= 1;
  if (effect.startupOff === 0 && !real && effect.back.length === 0) return null;
  return (
    <Section
      key="effect"
      title="重启后的效果"
      right={
        <button className="btn" onClick={() => onOpen('rollback')}>
          更改记录
        </button>
      }
    >
      {effect.startupOff > 0 && <Row name="开机启动少了" value={`${effect.startupOff} 个`} />}
      {real && (
        <Row name="内存占用少了" sub={`关掉的程序处理前占 ${fmtMb(effect.beforeMb)}，${effect.nowMb >= 1 ? `现在占 ${fmtMb(effect.nowMb)}` : '现在不占内存'}`} value={fmtMb(saved)} />
      )}
      {same && <Row name="内存占用差不多" sub={`关掉的程序处理前占 ${fmtMb(effect.beforeMb)}，现在占 ${fmtMb(effect.nowMb)}`} />}
      {effect.back.length > 0 && <Row wrap name={`${effect.back.join('、')} 没有保持关闭`} icon={<span className="ico warnt"><TriangleAlert /></span>} />}
    </Section>
  );
}

// 1. Before the check -----------------------------------------------------------
const Idle: React.FC<Props> = ({ snapshots, lastSeen, effect, onCheck, onOpen, onRestart }) => {
  const facts = useQuickFacts();
  // A change that did not take is not something that was done.
  const applied = (s: SnapshotRecord) => s.items.filter((i) => !i.restored && !i.failed);
  const last = snapshots.find((s) => !s.restored && applied(s).length > 0);
  const longUp = (facts?.uptimeHours ?? 0) >= 24 * 7;
  const seen = lastSeen && lastSeen.programs.length > 0 ? lastSeen : null;

  return (
    <>
      <Top
        title={lastSeen?.headline ? `上次体检：${lastSeen.headline}` : lastSeen ? `上次体检：${day(lastSeen.at)}` : last ? '没有体检记录' : '还没有体检'}
        sub={`${lastSeen?.headline ? `${day(lastSeen.at)}查的。` : ''}体检只检查不改动，大约 10 秒。`}
        figures={[...(seen ? [bootFigure(seen.programs.length, '上次体检时')] : []), uptimeFigure(facts)]}
        actions={
          <button className="btn pri big" onClick={onCheck}>
            <ScanSearch />
            开始体检
          </button>
        }
      />
      {(effect || seen) && <Cols left={[effectSection(effect, onOpen), seen && <BootList key="boot" seen programs={seen.programs} onOpen={onOpen} />]} />}
      <Cols
        left={[
          <Section key="last" title="上次处理">
            <Row
              wrap
              name={last ? describeItems(applied(last)) || last.summary : '还没有处理记录'}
              sub={last && day(last.timestamp)}
              control={
                <button className="btn" onClick={() => onOpen('rollback')}>
                  {last && applied(last).some((i) => i.reversible) ? '查看和撤销' : '查看记录'}
                </button>
              }
            />
          </Section>
        ]}
        right={[
          longUp && facts && (
            <Section key="restart" title="重启">
              <Row
                name={`已经 ${Math.floor(facts.uptimeHours / 24)} 天没有重启`}
                sub="建议重启一次"
                control={
                  <button className="btn" onClick={onRestart}>
                    <Power />
                    现在重启
                  </button>
                }
              />
            </Section>
          )
        ]}
      />
    </>
  );
};

const Failed: React.FC<Props> = ({ busy, lastSeen, onCheck, onCancel, onOpen }) => (
  <>
    <Top
      bad
      title="体检没做完"
      sub="什么都没有改动。再试一次；还不行就重启电脑后再试。"
      figures={[uptimeFigure(useQuickFacts())]}
      actions={
        <>
          <button className="btn pri big" onClick={onCheck} disabled={busy}>
            <RefreshCw />
            再试一次
          </button>
          <button className="btn big" onClick={onCancel}>
            返回首页
          </button>
        </>
      }
    />
    {lastSeen && lastSeen.programs.length > 0 && <Cols left={[<BootList key="boot" seen programs={lastSeen.programs} onOpen={onOpen} />]} />}
  </>
);

// 2. The verdict ----------------------------------------------------------------
const GROUP_TEXT: Record<PlanKind, { title: string; note: string }> = {
  runaway: { title: '结束占用过高的程序', note: '没保存的内容会丢失' },
  background: { title: '拦住后台程序', note: '软件不卸载，可以撤销' },
  startup: { title: '关掉开机启动', note: '软件不卸载，可以撤销' }
};

const memLabel = (p: PlanProgram) => (p.memMb >= 1 ? fmtMb(p.memMb) : p.running ? '很小' : p.runningUnknown ? '' : <small>没在运行</small>);

const Group: React.FC<{ group: PlanGroup; max: number; choices: Choices; onTick: Props['onTick']; onIgnore: Props['onIgnore'] }> = ({ group, max, choices, onTick, onIgnore }) => {
  const ticked = group.programs.filter((p) => isTicked(p, choices));
  const { title, note } = GROUP_TEXT[group.kind];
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
      right={group.kind === 'runaway' && <span className="tag bad">不能撤销</span>}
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
            icon={<ProgramIcon name={p.name} path={p.iconPath} />}
            sub={reason ?? (p.about ? whatItIs(p.about, p.name) : p.note)}
            warn={Boolean(p.heavy) || group.kind === 'runaway'}
            bar={p.memMb / max}
            value={memLabel(p)}
          >
            <p>{p.about ?? UNKNOWN_PROGRAM}</p>
            {p.actions[0] && <p>{p.actions[0].impactNote}</p>}
            <button className="btn" onClick={() => onIgnore(p)} aria-label={`以后别再建议 ${p.name}`}>
              别再建议
            </button>
          </Row>
        );
      })}
    </Section>
  );
};

const adviceIcon = (id: Advice['id']) => (id === 'restart' ? <Power /> : id === 'space' || id === 'ssd' ? <HardDrive /> : <Info />);

/** Everything worth knowing besides the programs: alerts, things that came back on, advice. */
function noteRows(d: Diagnosis, report: SystemScanReport, { snapshots, prefs, onOpen, onRestart }: Props): React.ReactNode[] {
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
        sub={`你关过${names.length > 1 ? '它们' : '它'}的开机启动，现在又是开着的`}
        icon={<span className="ico warnt"><RotateCcw /></span>}
        control={
          <button className="btn" onClick={() => onOpen('rollback')}>
            去看看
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
                if (a.id === 'restart') onRestart();
                else if (a.id === 'space') onOpen('clean');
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

const notes = (rows: React.ReactNode[]) =>
  rows.length > 0 && (
    <Section key="notes" title="另外">
      {rows}
    </Section>
  );

const Verdict: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, choices, prefs, onTick, onIgnore, onExecute, onCheck, onOpen } = props;
  const facts = useQuickFacts();
  const d = diagnose(report, prefs);
  const plan = planOf(d, choices);
  const listed = d.groups.flatMap((g) => g.programs);
  const boot = bootPrograms(report);
  useProgramIcons(listed.map((p) => p.iconPath || ''));

  const any = plan.actions.length > 0;
  const sum = (list: { memMb: number }[]) => list.reduce((a, p) => a + p.memMb, 0);
  const allMb = sum(listed);
  const tickedMb = sum(plan.groups.flatMap((g) => g.programs));
  const max = Math.max(1, ...listed.map((p) => p.memMb));
  const extra = noteRows(d, report, props);
  // Nothing to tick, or memory itself is the finding: the ring shows the free memory.
  const ownRing = listed.length === 0 || d.cause === 'memory';

  // Side by side, each next list under the shorter column.
  const sides: { rows: number; items: React.ReactNode[] }[] = [
    { rows: 0, items: [] },
    { rows: 0, items: [] }
  ];
  const place = (rows: number, item: React.ReactNode) => {
    const side = sides[0].rows <= sides[1].rows ? sides[0] : sides[1];
    side.items.push(item);
    side.rows += rows + 1.5;
  };
  for (const g of d.groups) place(g.programs.length, <Group key={g.kind} group={g} max={max} choices={choices} onTick={onTick} onIgnore={onIgnore} />);
  if (extra.length > 0) place(extra.length, notes(extra));

  return (
    <>
      <Top
        bad={d.cause === 'disk'}
        title={d.headline}
        sub={any ? `${d.sub}处理前自动备份。` : d.sub}
        gauge={
          ownRing
            ? undefined
            : allMb >= 1
              ? { ...sized(tickedMb), share: tickedMb / allMb, label: '勾选的占用' }
              : { value: String(plan.count), unit: '个', share: plan.count / listed.length, label: '已勾选' }
        }
        figures={[...(ownRing ? [] : [memoryFigure(facts)]), plan.startAfter < d.startCount ? bootFigure(`${d.startCount} → ${plan.startAfter}`, '处理后') : bootFigure(d.startCount, '现在'), ...(ownRing ? [uptimeFigure(facts)] : [])]}
        actions={
          <>
            {listed.length > 0 ? (
              <button className="btn pri big" onClick={onExecute} disabled={!any}>
                <Zap />
                {any ? `处理勾选的 ${plan.count} 个` : '先勾选要处理的'}
              </button>
            ) : (
              // Nothing to tick: a failing drive needs no button here, full memory leads to who holds it.
              d.cause === 'memory' && (
                <button className="btn pri big" onClick={() => onOpen('services')}>
                  <Activity />
                  看看谁占得多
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
      {listed.length === 0 && boot.length > 0 && <Cols left={[<BootList key="boot" programs={boot} onOpen={onOpen} />]} />}
      <Cols left={sides[0].items} right={sides[1].items} />
    </>
  );
};

// 5. Nothing to fix -------------------------------------------------------------
const Healthy: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, prefs, onCheck, onDone, onOpen } = props;
  const facts = useQuickFacts();
  const d = diagnose(report, prefs);
  const boot = bootPrograms(report);
  return (
    <>
      <Top
        title={d.headline}
        sub={d.sub}
        figures={[bootFigure(boot.length, '现在'), uptimeFigure(facts)]}
        actions={
          <>
            <button className="btn pri big" onClick={onDone}>
              <Check />
              好的
            </button>
            <button className="btn big" onClick={onCheck}>
              <RefreshCw />
              再体检一次
            </button>
          </>
        }
      />
      {boot.length > 0 && <Cols left={[<BootList key="boot" programs={boot} note={d.hiddenRunaway > 0 ? `有 ${d.hiddenRunaway} 个占用异常的程序已忽略。` : undefined} onOpen={onOpen} />]} />}
      <Cols
        left={[
          <Section key="slow" title="还是觉得慢">
            <Row
              name="看看现在谁占得多"
              sub="按内存、处理器和磁盘排行"
              control={
                <button className="btn" onClick={() => onOpen('services')}>
                  占用排行
                </button>
              }
            />
          </Section>
        ]}
        right={[notes(noteRows(d, report, props))]}
      />
    </>
  );
};

// 3. Working --------------------------------------------------------------------
const describe = (run: Run, admin: boolean): string => {
  const parts: string[] = [];
  for (const g of run.groups) {
    const n = g.programs.filter((p) => p.actions.some((a) => a.requiresAdmin === admin)).length;
    if (n === 0) continue;
    parts.push(g.kind === 'startup' ? `关掉 ${n} 个开机启动` : g.kind === 'background' ? `拦住 ${n} 个后台程序` : `结束 ${n} 个程序`);
  }
  return parts.join('，');
};

const Working: React.FC<{ run: Run }> = ({ run }) => {
  const facts = useQuickFacts();
  const userText = describe(run, false);
  const adminText = describe(run, true);
  const steps: { id: ExecStep; title: string }[] = [
    { id: 'backup', title: '备份现在的设置' },
    ...(userText ? [{ id: 'user' as ExecStep, title: userText }] : []),
    // Both halves can read the same, so say which one asks for permission.
    ...(adminText ? [{ id: 'admin' as ExecStep, title: userText ? `${adminText}（需要管理员确认）` : adminText }] : [])
  ];
  // With nothing to do unprompted, the "user" stage passes straight to the prompt.
  // "approved" is still the administrator step, only no longer waiting for an answer.
  const stage = run.step === 'approved' || (run.step === 'user' && !userText) ? 'admin' : run.step;
  const at = run.step === 'done' ? steps.length : Math.max(0, steps.findIndex((s) => s.id === stage));
  const current = steps[Math.min(at, steps.length - 1)];
  const asking = current.id === 'admin' && run.step !== 'done' && run.step !== 'approved';
  const share = at / steps.length;
  return (
    <>
      <Top
        title={run.step === 'done' ? '正在确认结果' : '正在处理，请别关窗口'}
        sub={`已完成 ${at} / ${steps.length} 步。处理完会再检查一次，大约半分钟。`}
        busy
        gauge={{ value: String(Math.round(share * 100)), unit: '%', share, label: '已完成' }}
        figures={[memoryFigure(facts), uptimeFigure(facts)]}
      />
      <Cols
        left={[
          <Section key="steps" title={`正在做这 ${steps.length} 步`} status>
            {steps.map((s, i) => {
              const state = i < at ? 'done' : i === at ? 'doing' : 'todo';
              const waiting = asking && state === 'doing';
              return (
                <Row
                  key={s.id}
                  wrap
                  name={s.title}
                  icon={<StateIcon state={state} />}
                  sub={waiting && '请在 Windows 弹窗里点「是」。程序名是 Windows PowerShell，点「否」会跳过这一步。'}
                  control={<span className="mut">{state === 'done' ? '完成' : waiting ? '等你确认' : state === 'doing' ? '进行中' : '等待'}</span>}
                />
              );
            })}
          </Section>
        ]}
      />
    </>
  );
};

// 4. Result ---------------------------------------------------------------------
const Result: React.FC<Props & { report: SystemScanReport; run: Run }> = ({ report, run, prefs, undoing, onUndo, onDone, onRestart, onOpen }) => {
  const facts = useQuickFacts();
  const before = diagnose(run.before, prefs);
  const after = diagnose(report, prefs);

  const { done, missed, off } = outcomeOf(run.groups, run.before, report);
  useProgramIcons([...done, ...missed].map((x) => x.program.iconPath || ''));
  const switchedOff = done.filter((d) => d.kind === 'startup');
  const changed = done.length > 0;
  const error = run.result?.error;
  const snapshot = run.result?.snapshotId;
  // Programs switched off keep running until the restart, so this is what they hold now.
  const saved = totalMb(bootPrograms(run.before).filter((p) => off.has(p.key)));

  // Never "done" when nothing was: the title follows what the computer shows.
  const title = !changed ? '没有改成' : error || missed.length > 0 ? '处理了一部分' : '处理好了';
  const note = !changed ? '电脑没有变化，见下方。' : switchedOff.length > 0 ? '开机启动的改动重启后生效。' : '改动已经生效。';
  const count = done.length + missed.length;

  return (
    <>
      <Top
        status
        title={title}
        sub={
          <>
            {note}
            {error && <span className="block warnt">{error}</span>}
          </>
        }
        done={changed && !error && missed.length === 0}
        gauge={!changed ? memoryGauge(facts) : saved >= 1 ? { ...sized(saved), share: done.length / count, label: '重启后约少占' } : { value: String(done.length), unit: '项', share: done.length / count, label: '改好了' }}
        figures={[before.startCount === after.startCount ? bootFigure(after.startCount, '没有变化') : bootFigure(`${before.startCount} → ${after.startCount}`, '重启后生效'), changed ? memoryFigure(facts) : uptimeFigure(facts)]}
        actions={
          <>
            <button className="btn pri big" onClick={onDone}>
              <Check />
              完成
            </button>
            {switchedOff.length > 0 && (
              <button className="btn big" onClick={onRestart}>
                <Power />
                现在重启
              </button>
            )}
            {snapshot && changed && (
              <button className="btn big" onClick={() => onUndo(snapshot)} disabled={undoing}>
                <Undo2 />
                {undoing ? '撤销中…' : '撤销这次处理'}
              </button>
            )}
          </>
        }
      />
      <Cols
        left={[
          done.length > 0 && (
            <Section key="done" title={`改好了 ${done.length} 项`}>
              {done.map(({ program: p, what }) => (
                <Row key={p.id} name={p.name} sub={what} icon={<ProgramIcon name={p.name} path={p.iconPath} />} control={<span className="ico done"><Check aria-hidden="true" /></span>} />
              ))}
            </Section>
          )
        ]}
        right={[
          missed.length > 0 && (
            <Section key="missed" title={`没改成 ${missed.length} 项`}>
              {missed.map(({ program: p, why }) => (
                <Row key={p.id} wrap name={p.name} sub={why} warn icon={<ProgramIcon name={p.name} path={p.iconPath} />} control={<span className="ico warnt"><X aria-hidden="true" /></span>} />
              ))}
            </Section>
          ),
          snapshot && changed && (
            <Section key="later" title="软件不正常时">
              <Row
                name="单独恢复它"
                sub="每一项都可以分开恢复"
                control={
                  <button className="btn" onClick={() => onOpen('rollback')}>
                    更改记录
                  </button>
                }
              />
            </Section>
          )
        ]}
      />
    </>
  );
};

const Checking: React.FC<{ onCancel: () => void }> = ({ onCancel }) => {
  const facts = useQuickFacts();
  return (
    <Reading
      title="正在体检"
      figures={[memoryFigure(facts), uptimeFigure(facts)]}
      actions={
        <button className="btn big" onClick={onCancel}>
          <X />
          停止体检
        </button>
      }
    />
  );
};

export const HomePage: React.FC<Props> = (props) => {
  const { report, scanning, failed, run } = props;
  if (run) return run.result && report && !scanning ? <Result {...props} report={report} run={run} /> : <Working run={run} />;
  if (scanning) return <Checking onCancel={props.onCancel} />;
  if (failed) return <Failed {...props} />;
  if (!report) return <Idle {...props} />;
  const d = diagnose(report, props.prefs);
  return d.groups.length === 0 && d.cause !== 'disk' && d.cause !== 'memory' ? <Healthy {...props} report={report} /> : <Verdict {...props} report={report} />;
};
