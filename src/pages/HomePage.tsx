import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  Clock,
  Info,
  LoaderCircle,
  Power,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Shield,
  SlidersHorizontal,
  TriangleAlert,
  Undo2,
  X,
  Zap
} from 'lucide-react';
import type { BootEffect, ExecStep, QuickFacts, ScanPart, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { bootPrograms, diagnose, isTicked, outcomeOf, planOf, startKeysOf, wantedOn, type Advice, type BootProgram, type Choices, type Diagnosis, type PlanGroup, type PlanKind, type PlanProgram, type Prefs } from '../lib/diagnose';
import type { LastSeen, SeenProgram } from '../lib/lastSeen';
import { describeItems, turnedOff } from '../lib/turnedOff';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Banner, Bar, Lane, Tick, fmtMb } from '../components/ui';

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
const uptimeText = (hours: number) => (hours >= 24 ? `${Math.floor(hours / 24)} 天` : `${Math.max(1, Math.round(hours))} 小时`);
const totalMb = (list: { mb: number }[]) => list.reduce((a, p) => a + p.mb, 0);
const Spin: React.FC = () => <LoaderCircle className="spin" aria-hidden="true" />;

function useQuickFacts(): QuickFacts | null {
  const [facts, setFacts] = useState<QuickFacts | null>(null);
  useEffect(() => {
    window.iguard.quickFacts().then(setFacts).catch(() => {});
  }, []);
  return facts;
}

/** Low windows list fewer programs so the home page still fits without scrolling. */
function useShortWindow(): boolean {
  const [short, setShort] = useState(() => window.matchMedia('(max-height: 700px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-height: 700px)');
    const update = () => setShort(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return short;
}

// The same three shapes on every state ------------------------------------------
interface Figure {
  label: string;
  value: React.ReactNode;
  unit?: string;
  /** Left out when there is nothing a bar would show. */
  used?: number;
  max: number;
  note: React.ReactNode;
  warn?: boolean;
  /** Memory: one line of text while it is fine. */
  hardware?: boolean;
}

const Stats: React.FC<{ items: Figure[]; extra?: string }> = ({ items, extra }) => {
  const hardware = items.filter((f) => f.hardware);
  const quiet = hardware.length > 0 && !hardware.some((f) => f.warn);
  const cards = quiet ? items.filter((f) => !f.hardware) : items;
  return (
    <>
      {cards.length > 0 && (
        <div className={`stats ${cards.length === 1 ? 'one' : cards.length === 2 ? 'two' : ''}`}>
          {cards.map((f) => (
            <section key={f.label} className="tile">
              <h3>{f.label}</h3>
              <p className="num big-num">
                {f.value}
                {f.unit && <small>{f.unit}</small>}
              </p>
              {f.used !== undefined && <Bar value={f.used} max={f.max} />}
              <p className={`sm ${f.warn ? 'warnt' : 'mut'}`}>{f.note}</p>
            </section>
          ))}
        </div>
      )}
      {quiet && (
        <section className="tile hwline">
          {hardware.map((f) => (
            <p key={f.label}>
              <span className="mut">{f.label}</span>
              <b className="num">
                {f.value} {f.unit}
              </b>
              <span className="mut">/ {Math.round(f.max)} {f.unit}</span>
            </p>
          ))}
          {extra && <p className="mut">{extra}</p>}
        </section>
      )}
    </>
  );
};

const ramFigure = (free: number, total: number): Figure => {
  const fine = total > 0 && free / total > 0.3;
  return { hardware: true, label: '可用内存', value: free, unit: 'GB', used: Math.max(0, total - free), max: total, warn: !fine, note: `一共 ${Math.round(total)} GB，${fine ? '很够用' : '有点紧'}` };
};

const hardwareFigures = (free: number, total: number): Figure[] => [ramFigure(free, total)];

/** Only programs that hold something get a bar; the others are counted in one line. */
const BootTile: React.FC<{ programs: SeenProgram[]; note?: string; onOpen: Props['onOpen'] }> = ({ programs, note, onOpen }) => {
  const shown = programs.filter((p) => p.mb >= 1).slice(0, useShortWindow() ? 3 : 5);
  const max = Math.max(1, ...shown.map((p) => p.mb));
  const small = programs.filter((p) => p.mb >= 1).length - shown.length;
  const still = programs.filter((p) => p.mb < 1).length;
  return (
    <section className="tile">
      <div className="title">
        <h2>开机启动 {programs.length} 个</h2>
        <button className="btn" onClick={() => onOpen('startup')}>
          查看全部
        </button>
      </div>
      {shown.length > 0 && (
        <div className="lanes">
          {shown.map((p) => (
            <Lane key={p.key} name={p.name} value={p.mb} max={max} label={fmtMb(p.mb)} />
          ))}
        </div>
      )}
      <p className="sm mut">
        {shown.length === 0 ? '当时都没占内存。' : `一共占 ${fmtMb(totalMb(programs.filter((p) => p.mb >= 1)))}。${small > 0 ? `还有 ${small} 个占得更少。` : ''}${still > 0 ? `另外 ${still} 个当时没占内存。` : ''}`}
        {note}
      </p>
    </section>
  );
};

/** What the last changes came to. Only figures that were measured, and what did not hold. */
const EffectTile: React.FC<{ effect: BootEffect; onOpen: Props['onOpen'] }> = ({ effect, onOpen }) => {
  const saved = effect.beforeMb - effect.nowMb;
  // A few MB either way is how memory always moves, not something that was saved.
  const real = saved >= Math.max(10, effect.beforeMb * 0.1);
  const same = !real && effect.beforeMb >= 1 && effect.nowMb >= 1;
  if (effect.startupOff === 0 && !real && effect.back.length === 0) return null;
  return (
    <section className="tile">
      <div className="title">
        <h2>重启后的效果</h2>
        <button className="btn" onClick={() => onOpen('rollback')}>
          去更改记录
        </button>
      </div>
      {(effect.startupOff > 0 || real) && (
        <div className="effect">
          {effect.startupOff > 0 && (
            <div>
              <p className="sm mut">开机启动少了</p>
              <p className="num big-num acct">
                {effect.startupOff}
                <small>个</small>
              </p>
            </div>
          )}
          {real && (
            <div>
              <p className="sm mut">内存占用少了</p>
              <p className="num big-num acct">{fmtMb(saved)}</p>
              <p className="sm mut">
                关掉的程序处理前占 {fmtMb(effect.beforeMb)}，{effect.nowMb >= 1 ? `现在占 ${fmtMb(effect.nowMb)}` : '现在不占内存'}
              </p>
            </div>
          )}
        </div>
      )}
      {same && (
        <p className="sm mut">
          关掉的程序处理前占 {fmtMb(effect.beforeMb)}，现在占 {fmtMb(effect.nowMb)}。
        </p>
      )}
      {effect.back.length > 0 && <p className="sm warnt">{effect.back.join('、')} 没有保持关闭。</p>}
    </section>
  );
};

// 1. Before the check -----------------------------------------------------------
const Idle: React.FC<Props> = ({ snapshots, lastSeen, effect, onCheck, onOpen, onRestart }) => {
  const facts = useQuickFacts();
  // A change that did not take is not something that was done.
  const applied = (s: SnapshotRecord) => s.items.filter((i) => !i.restored && !i.failed);
  const last = snapshots.find((s) => !s.restored && applied(s).length > 0);
  const did = last ? describeItems(applied(last)) || last.summary : '';
  const longUp = (facts?.uptimeHours ?? 0) >= 24 * 7;
  const seen = lastSeen && lastSeen.programs.length > 0 ? lastSeen : null;

  return (
    <div className="stack">
      <Banner
        title={lastSeen?.headline ? `上次体检：${lastSeen.headline}` : lastSeen ? `上次体检：${day(lastSeen.at)}` : last ? '没有体检记录' : '还没有体检'}
        sub={`${lastSeen?.headline ? `${day(lastSeen.at)}查的。` : ''}体检只检查不改动，大约 10 秒。`}
        actions={
          <button className="btn pri big" onClick={onCheck}>
            <ScanSearch />
            开始体检
          </button>
        }
      />
      {effect === 'soon' ? (
        <section className="tile foot">
          <Clock />
          <p className="grow">重启后的效果要等开机满 2 分钟再统计。</p>
        </section>
      ) : (
        effect && <EffectTile effect={effect} onOpen={onOpen} />
      )}
      {facts ? (
        <Stats items={hardwareFigures(facts.freeRamGb, facts.totalRamGb)} extra={`已开机 ${uptimeText(facts.uptimeHours)}`} />
      ) : (
        <section className="tile">
          <p className="row mut" role="status">
            <Spin />
            正在读内存…
          </p>
        </section>
      )}
      {seen && <BootTile programs={seen.programs} onOpen={onOpen} />}
      <section className="tile foot">
        {last ? <RotateCcw /> : <Clock />}
        <div className="grow">
          <h3>{last ? `上次处理：${did}` : '还没有处理记录'}</h3>
          {last && <p className="sm mut">{day(last.timestamp)}</p>}
        </div>
        {longUp && (
          <button className="btn" onClick={onRestart}>
            <Power />
            建议重启一次
          </button>
        )}
        <button className="btn" onClick={() => onOpen('rollback')}>
          {last && applied(last).some((i) => i.reversible) ? '查看和撤销' : '查看记录'}
        </button>
      </section>
    </div>
  );
};

// Checking. Each part is ticked off when the scan says it is finished. ------------------
const PARTS: [ScanPart, string][] = [
  ['startup', '开机启动'],
  ['programs', '后台程序'],
  ['settings', '系统设置'],
  ['disks', '硬盘健康']
];

const Checking: React.FC<{ onCancel: () => void }> = ({ onCancel }) => {
  const [secs, setSecs] = useState(0);
  const [done, setDone] = useState<ScanPart[]>([]);
  useEffect(() => window.iguard.onScanPart(setDone), []);
  useEffect(() => {
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="stack">
      <Banner
        status
        title="正在体检"
        sub={
          <>
            {secs < 20 ? '只检查不改动，大约 10 秒。' : '比平时慢，请稍等。'}
            <span aria-hidden="true">已用 {secs} 秒。</span>
          </>
        }
        actions={
          <button className="btn big" onClick={onCancel}>
            <X />
            停止体检
          </button>
        }
      />
      <section className="tile">
        <div className="bar" role="progressbar" aria-label="体检进度" aria-valuemin={0} aria-valuemax={PARTS.length} aria-valuenow={done.length}>
          <i className="hi grow-in" style={{ width: `${(done.length / PARTS.length) * 100}%` }} />
        </div>
        <ul className="runlist flush">
          {PARTS.map(([id, label]) => {
            const ok = done.includes(id);
            return (
              <li key={id} className={ok ? 'done' : undefined}>
                {ok ? <CircleCheck /> : <Spin />}
                <span className="grow">{label}</span>
                <span className="sm mut">{ok ? '查完了' : '正在查'}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
};

const Failed: React.FC<Props> = ({ busy, onCheck, onCancel }) => {
  const facts = useQuickFacts();
  return (
    <div className="stack">
      <Banner
        bad
        title="体检没做完"
        sub="什么都没有改动。再试一次；还不行就重启电脑后再试。"
        actions={
          <>
            <button className="btn big" onClick={onCancel}>
              返回首页
            </button>
            <button className="btn pri big" onClick={onCheck} disabled={busy}>
              <RefreshCw />
              再试一次
            </button>
          </>
        }
      />
      {facts && <Stats items={hardwareFigures(facts.freeRamGb, facts.totalRamGb)} />}
    </div>
  );
};

// 2. The verdict ----------------------------------------------------------------
const GROUP_TEXT: Record<PlanKind, { title: (n: number) => string; note: string }> = {
  runaway: { title: (n) => `结束 ${n} 个占用过高的程序`, note: '没保存的内容会丢失，请先确认。' },
  background: { title: (n) => `拦住 ${n} 个后台程序`, note: '软件不卸载。' },
  startup: { title: (n) => `关掉 ${n} 个开机启动`, note: '软件不卸载。' }
};

const memLabel = (p: PlanProgram) => (p.memMb >= 1 ? fmtMb(p.memMb) : p.running ? '占用很小' : p.runningUnknown ? '' : '没在运行');

/** One line of the to-do list: tick, what it is, whether it can be undone, details. */
const PlanRow: React.FC<{
  tick: React.ReactNode;
  title: string;
  note: React.ReactNode;
  noteTitle?: string;
  off: boolean;
  irreversible: string | null;
  button: React.ReactNode;
  children?: React.ReactNode;
}> = (p) => (
  <div className="prow">
    <div className="phead">
      {p.tick}
      <div className="min-w-0">
        <h3 className={p.off ? 'mut' : undefined}>{p.title}</h3>
        <p className="sm mut" title={p.noteTitle}>
          {p.note}
        </p>
      </div>
      {p.irreversible ? (
        <span className="tag bad">
          <TriangleAlert />
          {p.irreversible}
        </span>
      ) : (
        <span className="tag ok">
          <Undo2 />
          可以撤销
        </span>
      )}
      {p.button}
    </div>
    {p.children}
  </div>
);

const Group: React.FC<{ group: PlanGroup; max: number; choices: Choices; onTick: Props['onTick']; onIgnore: Props['onIgnore'] }> = ({ group, max, choices, onTick, onIgnore }) => {
  const [open, setOpen] = useState(false);
  const ticked = group.programs.filter((p) => isTicked(p, choices));
  const all = ticked.length === group.programs.length;
  const spared = group.programs.filter((p) => p.optional && !isTicked(p, choices)).length;
  const title = GROUP_TEXT[group.kind].title(ticked.length || group.programs.length);
  const names = group.programs.map((p) => p.name).join('、');
  // The group box never ticks an optional program: those are chosen one by one, by name.
  const toggleAll = () => {
    const sure = group.programs.filter((p) => !p.optional);
    if (ticked.length > 0) onTick(ticked, false);
    else if (sure.length > 0) onTick(sure, true);
    else setOpen(true);
  };
  return (
    <PlanRow
      tick={<Tick state={ticked.length === 0 ? false : all ? true : 'mixed'} label={title} onClick={toggleAll} />}
      title={title}
      off={ticked.length === 0}
      noteTitle={`${GROUP_TEXT[group.kind].note} ${names}`}
      note={
        <>
          {names}
          {spared > 0 && <span className="warnt"> · {spared} 个未勾选</span>}
        </>
      }
      irreversible={group.kind === 'runaway' ? '不能撤销' : null}
      button={
        <button className="btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? '收起' : '看明细'}
          {open ? <ChevronUp /> : <ChevronDown />}
        </button>
      }
    >
      {open && (
        <ul className="items">
          <li className="sm mut">{GROUP_TEXT[group.kind].note}</li>
          {group.programs.map((p) => (
            <li key={p.id} className="item">
              <Tick state={isTicked(p, choices)} label={`勾选 ${p.name}`} onClick={() => onTick([p], !isTicked(p, choices))} />
              <div className="grow">
                <div className="row wrap !gap-2">
                  <ProgramIcon name={p.name} path={p.iconPath} size={20} />
                  <h3>{p.name}</h3>
                  {memLabel(p) && <span className="tag">{memLabel(p)}</span>}
                </div>
                {p.memMb > 0 && (
                  <div className="mt-1.5 mb-1">
                    <Bar value={p.memMb} max={max} hi={isTicked(p, choices)} />
                  </div>
                )}
                {p.about && <p className="sm">{p.about}</p>}
                {p.note && <p className="sm mut">{p.note}</p>}
                {p.actions[0] && (
                  <p className="sm">
                    {p.actions[0].impactNote}
                  </p>
                )}
              </div>
              <button className="btn plain" onClick={() => onIgnore(p)} aria-label={`以后别再建议 ${p.name}`}>
                别再建议
              </button>
            </li>
          ))}
        </ul>
      )}
    </PlanRow>
  );
};

const AdviceTile: React.FC<{ advice: Advice; onRestart: () => void; onOpen: Props['onOpen'] }> = ({ advice, onRestart, onOpen }) => (
  <section className="tile foot">
    <Info />
    <p className="grow">{advice.text}</p>
    {advice.button && (
      <button
        className="btn"
        onClick={() => {
          if (advice.id === 'restart') onRestart();
          else if (advice.id === 'space') onOpen('clean');
          else window.iguard.openSettings(advice.id === 'power' ? 'power' : 'animations');
        }}
      >
        {advice.button}
      </button>
    )}
  </section>
);

/** Something iGuard switched off is starting by itself again. */
const BackOnTile: React.FC<{ snapshots: SnapshotRecord[]; report: SystemScanReport; prefs: Prefs; onOpen: Props['onOpen'] }> = ({ snapshots, report, prefs, onOpen }) => {
  const names = [...new Set(turnedOff(snapshots, report, wantedOn(prefs)).filter((e) => e.backOn).map((e) => e.name))];
  if (names.length === 0) return null;
  const text = names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 个程序` : names.join('、');
  // Latin letters get a space between them and Chinese.
  const latin = (c: string) => /[\x21-\x7e]/.test(c);
  return (
    <section className="tile foot">
      <RotateCcw />
      <p className="grow">
        {`你关过${latin(text[0]) ? ' ' : ''}${text}${latin(text[text.length - 1]) ? ' ' : ''}的开机启动，现在又是开着的。`}
      </p>
      <button className="btn" onClick={() => onOpen('rollback')}>
        去看看
      </button>
    </section>
  );
};

const Verdict: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, choices, prefs, onTick, onIgnore, onExecute, onCheck, onOpen, onRestart } = props;
  const d = diagnose(report, prefs);
  const plan = planOf(d, choices);
  const boot = bootPrograms(report);
  useProgramIcons(d.groups.flatMap((g) => g.programs.map((p) => p.iconPath || '')));

  const stopping = new Set(plan.groups.filter((g) => g.kind !== 'runaway').flatMap((g) => g.programs.flatMap(startKeysOf)));
  const saved = totalMb(boot.filter((p) => stopping.has(p.key)));
  const off = d.startCount - plan.startAfter;
  const any = plan.actions.length > 0;
  // The disk verdict already says what its alert says, and a full C drive has its own line below.
  const alerts = d.alerts.filter((a) => d.cause !== 'disk' && a.id !== 'low_space');

  return (
    <div className="stack">
      <Banner
        bad={d.cause === 'disk'}
        title={d.headline}
        sub={d.sub}
        actions={
          <>
            <button className="btn big" onClick={onCheck}>
              <RefreshCw />
              重新体检
            </button>
            <button className="btn pri big" onClick={onExecute} disabled={!any}>
              <Zap />
              {any ? `处理勾选的 ${plan.count} 个程序` : '请先在下面勾选'}
            </button>
          </>
        }
      />
      <Stats
        items={[
          {
            label: '开机启动',
            value: off > 0 ? `${d.startCount} → ${plan.startAfter}` : d.startCount,
            unit: '个',
            max: d.startCount,
            // Green is kept for an amount worth having on this computer.
            note: saved >= 1 ? <span className={saved >= Math.max(200, report.hardware.totalRamGb * 1024 * 0.03) ? 'acct' : undefined}>勾选的程序现在占 {fmtMb(saved)} 内存</span> : off > 0 ? '勾选的程序现在没占内存' : '还没有勾选'
          },
          ...hardwareFigures(report.hardware.freeRamGb, report.hardware.totalRamGb)
        ]}
      />
      {d.groups.length > 0 && (
        <section className="tile !gap-1">
          <div className="title">
            <h2>要处理的项目</h2>
            <span className="sm mut">处理前自动备份</span>
          </div>
          <div className="prows">
            {d.groups.map((g) => (
              <Group key={g.kind} group={g} max={Math.max(1, ...d.groups.flatMap((x) => x.programs.map((p) => p.memMb)))} choices={choices} onTick={onTick} onIgnore={onIgnore} />
            ))}
          </div>
        </section>
      )}
      {alerts.map((a) => (
        <section key={a.id} className="tile alarm foot">
          <TriangleAlert className="badt" />
          <p className="grow">
            {a.title}。{a.description}
          </p>
        </section>
      ))}
      <BackOnTile snapshots={props.snapshots} report={report} prefs={prefs} onOpen={onOpen} />
      {d.advice.map((a) => (
        <AdviceTile key={a.id} advice={a} onRestart={onRestart} onOpen={onOpen} />
      ))}
    </div>
  );
};

// 5. Nothing to fix -------------------------------------------------------------
const Healthy: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, prefs, onCheck, onDone, onOpen, onRestart } = props;
  const d = diagnose(report, prefs);
  const boot = bootPrograms(report);
  return (
    <div className="stack">
      <Banner
        title={d.headline}
        sub={d.sub}
        actions={
          <>
            <button className="btn big" onClick={onCheck}>
              <RefreshCw />
              再体检一次
            </button>
            <button className="btn pri big" onClick={onDone}>
              <Check />
              好的
            </button>
          </>
        }
      />
      <Stats items={hardwareFigures(report.hardware.freeRamGb, report.hardware.totalRamGb)} />
      {boot.length > 0 && <BootTile programs={boot} note={d.hiddenRunaway > 0 ? `有 ${d.hiddenRunaway} 个占用异常的程序已忽略。` : undefined} onOpen={onOpen} />}
      <section className="tile foot">
        <CircleHelp />
        <p className="grow">还是觉得慢？</p>
        <button className="btn" onClick={() => onOpen('services')}>
          查看占用排行
        </button>
      </section>
      <BackOnTile snapshots={props.snapshots} report={report} prefs={prefs} onOpen={onOpen} />
      {d.advice.map((a) => (
        <AdviceTile key={a.id} advice={a} onRestart={onRestart} onOpen={onOpen} />
      ))}
    </div>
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
  const userText = describe(run, false);
  const adminText = describe(run, true);
  const both = Boolean(userText && adminText);
  const steps: { id: ExecStep; title: string }[] = [
    { id: 'backup', title: '备份现在的设置' },
    // Both halves can read the same, so say which one asks for permission.
    ...(userText ? [{ id: 'user' as ExecStep, title: both ? userText : userText }] : []),
    ...(adminText ? [{ id: 'admin' as ExecStep, title: both ? `${adminText}（需要管理员确认）` : adminText }] : [])
  ];
  // With nothing to do unprompted, the "user" stage passes straight to the prompt.
  // "approved" is still the administrator step, only no longer waiting for an answer.
  const stage = run.step === 'approved' || (run.step === 'user' && !userText) ? 'admin' : run.step;
  const at = run.step === 'done' ? steps.length : Math.max(0, steps.findIndex((s) => s.id === stage));
  const current = steps[Math.min(at, steps.length - 1)];
  const asking = current.id === 'admin' && run.step !== 'done' && run.step !== 'approved';
  return (
    <div className="stack">
      <Banner title={run.step === 'done' ? '正在确认结果…' : '正在处理，请别关窗口'} sub={`处理完会再检查一次，大约半分钟。已完成 ${at} / ${steps.length} 步。`}>
        <Bar value={at} max={steps.length} hi />
      </Banner>
      <section className="tile" role="status">
        <ul className="runlist">
          {steps.map((s, i) => {
            const state = i < at ? 'done' : i === at ? 'doing' : 'todo';
            const waiting = asking && state === 'doing';
            return (
              <li key={s.id} className={state} aria-current={state === 'doing' ? 'step' : undefined}>
                {state === 'done' ? <CircleCheck /> : state === 'doing' ? <Spin /> : <CircleDashed />}
                <span className="grow">
                  {s.title}
                  {waiting && <span className="block sm mut">请在 Windows 弹窗里点「是」。程序名是 Windows PowerShell，点「否」会跳过这一步。</span>}
                </span>
                <span className="sm">{state === 'done' ? '完成' : waiting ? '等待确认' : state === 'doing' ? '进行中' : '等待'}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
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
  const saved = totalMb(bootPrograms(run.before).filter((p) => off.has(p.key)));

  // Never "done" when nothing was: the title follows what the computer shows.
  const title = !changed ? '没有改成' : error || missed.length > 0 ? '处理了一部分' : '处理好了';
  const note = !changed
    ? '电脑没有变化，见下方。'
    : switchedOff.length > 0 ? '开机启动的改动重启后生效。' : '改动已经生效。';

  return (
    <div className="stack">
      <Banner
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
            {snapshot && changed && (
              <button className="btn big" onClick={() => onUndo(snapshot)} disabled={undoing}>
                <Undo2 />
                {undoing ? '撤销中…' : '撤销这次处理'}
              </button>
            )}
            {switchedOff.length > 0 && (
              <button className="btn big" onClick={onRestart}>
                <Power />
                现在重启
              </button>
            )}
            <button className="btn pri big" onClick={onDone}>
              <Check />
              完成
            </button>
          </>
        }
      />
      {changed && (
        <Stats
          items={[
            {
              label: '开机启动',
              value: before.startCount === after.startCount ? after.startCount : `${before.startCount} → ${after.startCount}`,
              unit: '个',
              max: before.startCount,
              note: saved >= 1 ? <span className="acct">重启后约少占 {fmtMb(saved)} 内存</span> : '设置为开机启动的程序'
            },
            ...hardwareFigures(report.hardware.freeRamGb, report.hardware.totalRamGb)
          ]}
        />
      )}
      <section className="tile !gap-1">
        <div className="title">
          <h2>逐项结果</h2>
          <span className="sm mut">
            {done.length} 项改好了{missed.length > 0 ? `，${missed.length} 项没改成` : ''}
          </span>
        </div>
        <ul className="list">
          {missed.map(({ program: p, why }) => (
            <li key={p.id}>
              <span className="tag warn">
                <X />
              </span>
              <div className="grow">
                <h3>{p.name}</h3>
                <p className="sm mut">{why}</p>
              </div>
            </li>
          ))}
          {done.map(({ program: p, what }) => (
            <li key={p.id}>
              <span className="tag ok">
                <Check />
              </span>
              <div className="grow">
                <h3>{p.name}</h3>
                <p className="sm mut">{what}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {snapshot && changed && (
        <section className="tile foot">
          <CircleHelp />
          <p className="grow">软件不正常时，可在更改记录里恢复。</p>
          <button className="btn" onClick={() => onOpen('rollback')}>
            去更改记录
          </button>
        </section>
      )}
    </div>
  );
};

export const HomePage: React.FC<Props> = (props) => {
  const { report, scanning, failed, run } = props;
  if (run) return run.result && report && !scanning ? <Result {...props} report={report} run={run} /> : <Working run={run} />;
  if (scanning) return <Checking onCancel={props.onCancel} />;
  if (failed) return <Failed {...props} />;
  if (!report) return <Idle {...props} />;
  const d = diagnose(report, props.prefs);
  return d.groups.length === 0 && d.cause !== 'disk' && d.cause !== 'memory' ? (
    <Healthy {...props} report={report} />
  ) : (
    <Verdict {...props} report={report} />
  );
};
