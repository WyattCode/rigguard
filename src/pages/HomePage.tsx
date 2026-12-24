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
  Trash2,
  TriangleAlert,
  Undo2,
  X,
  Zap
} from 'lucide-react';
import type { ExecStep, QuickFacts, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { bootPrograms, diagnose, isTicked, outcomeOf, planOf, type Advice, type BootProgram, type Choices, type Diagnosis, type PlanGroup, type PlanKind, type PlanProgram, type Prefs } from '../lib/diagnose';
import type { LastSeen, SeenProgram } from '../lib/lastSeen';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { Bar, Lane, SegBar, Strip, Tick, fmtMb } from '../components/ui';

/** What was done, kept so the result screen can compare and undo. */
export interface Run {
  before: SystemScanReport;
  groups: PlanGroup[];
  cleaned: boolean;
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
  run: Run | null;
  snapshots: SnapshotRecord[];
  undoing: boolean;
  choices: Choices;
  prefs: Prefs;
  clean: boolean;
  onTick: (programs: PlanProgram[], on: boolean) => void;
  onIgnore: (program: PlanProgram) => void;
  onClean: (on: boolean) => void;
  onCheck: () => void;
  onCancel: () => void;
  onExecute: () => void;
  onUndo: (snapshotId: string) => void;
  onDone: () => void;
  onRestart: () => void;
  onOpen: (page: 'services' | 'temp' | 'rollback') => void;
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

// Tiles used on several states --------------------------------------------------
const BootTile: React.FC<{ programs: SeenProgram[]; title: string; note: string }> = ({ programs, title, note }) => {
  const shown = programs.slice(0, useShortWindow() ? 5 : 8);
  const max = Math.max(1, ...shown.map((p) => p.mb));
  return (
    <section className="tile">
      <div>
        <h2>{title}</h2>
        <p className="sm mut">{note}</p>
      </div>
      <div className="lanes">
        {shown.map((p) => (
          <Lane key={p.key} name={p.name} value={p.mb} max={max} label={p.mb >= 1 ? fmtMb(p.mb) : '没在运行'} />
        ))}
      </div>
      {programs.length > shown.length && <p className="sm mut">另外 {programs.length - shown.length} 个占得更少</p>}
    </section>
  );
};

const SpaceTiles: React.FC<{ freeRam: number; totalRam: number; cFree: number; cTotal: number }> = ({ freeRam, totalRam, cFree, cTotal }) => (
  <div className="tg duo">
    <section className="tile">
      <div>
        <h2>{totalRam > 0 && freeRam / totalRam > 0.3 ? '内存很够用' : '内存有点紧'}</h2>
        <p className="sm mut">一共 {Math.round(totalRam)} GB</p>
      </div>
      <p className="num big-num">
        {freeRam}
        <small>GB 可用</small>
      </p>
      <Bar value={Math.max(0, totalRam - freeRam)} max={totalRam} tall />
      <p className="sm mut">填色部分是正在用的</p>
    </section>
    {cTotal > 0 && (
      <section className="tile">
        <div>
          <h2>{cFree >= 20 && cFree / cTotal >= 0.08 ? 'C 盘还够用' : 'C 盘快满了'}</h2>
          <p className="sm mut">一共 {Math.round(cTotal)} GB</p>
        </div>
        <p className="num big-num">
          {Math.round(cFree)}
          <small>GB 剩余</small>
        </p>
        <Bar value={Math.max(0, cTotal - cFree)} max={cTotal} tall />
        <p className="sm mut">填色部分是已经用掉的</p>
      </section>
    )}
  </div>
);

// 1. Before the check -----------------------------------------------------------
const Idle: React.FC<Props> = ({ snapshots, lastSeen, onCheck, onOpen, onRestart }) => {
  const facts = useQuickFacts();
  const last = snapshots.find((s) => !s.restored);
  // Changes undone one by one no longer count.
  const count = (kind: string) => last?.items.filter((i) => i.kind === kind && !i.restored).length ?? 0;
  const did = last
    ? [
        count('set_startup') && `改了 ${count('set_startup')} 个开机启动项`,
        count('seal_target') && `拦住了 ${count('seal_target')} 个后台程序`,
        count('clean_cache') && '清理了临时文件',
        count('set_tuning') && `调整了 ${count('set_tuning')} 项系统设置`,
        count('kill_process') && `结束了 ${count('kill_process')} 个程序`
      ]
        .filter(Boolean)
        .join('，') || last.summary
    : '';
  const longUp = (facts?.uptimeHours ?? 0) >= 24 * 7;
  const checks: [React.ReactNode, string, string][] = [
    [<Power key="i" />, '开机启动的程序', '哪些一开机就自己跑起来'],
    [<Activity key="i" />, '后台在运行的程序', '哪些没开窗口却一直占着'],
    [<Trash2 key="i" />, '能清理的文件', '临时文件和缓存'],
    [<SlidersHorizontal key="i" />, '系统设置', '省电和休眠这些开关']
  ];

  return (
    <div className="tg home">
      <section className="tile lead hero">
        <div>
          <h1>
            电脑变慢了？
            <br />
            先看看慢在哪
          </h1>
          <p className="mt-2.5">体检只看、不改。看完告诉你原因，要不要处理由你决定。</p>
        </div>
        <div className="col !gap-2">
          <button className="btn pri big" onClick={onCheck}>
            <ScanSearch />
            开始体检
          </button>
          <p className="sm mut text-center">大约 10 秒，过程中随时可以停下</p>
        </div>
        <div>
          <p className="sm mut mb-1">体检会看这四样</p>
          <ul className="checks">
            {checks.map(([icon, label, note]) => (
              <li key={label}>
                {icon}
                <b className="grow">{label}</b>
                <span className="mut sm">{note}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <div className="col">
        {lastSeen && lastSeen.programs.length > 0 && (
          <BootTile
            programs={lastSeen.programs}
            title={`开机时有 ${lastSeen.programs.length} 个程序自动启动`}
            note={`${day(lastSeen.at)}体检时看到的。条越长，当时占的内存越多。`}
          />
        )}
        {facts ? (
          <SpaceTiles freeRam={facts.freeRamGb} totalRam={facts.totalRamGb} cFree={facts.cFreeGb} cTotal={facts.cTotalGb} />
        ) : (
          <section className="tile">
            <p className="row mut" role="status">
              <Spin />
              正在读内存和硬盘…
            </p>
          </section>
        )}
        {!lastSeen && (
          <section className="tile grow">
            <h2>体检之后你会看到</h2>
            <ul className="list">
              <li>每个开机启动的程序占了多少内存</li>
              <li>哪些可以关，关了会怎样</li>
              <li>改完随时可以撤回</li>
            </ul>
          </section>
        )}
      </div>
      <section className="tile foot">
        {last ? <RotateCcw /> : <Clock />}
        <div className="grow">
          <h3>{last ? `上次处理：${did}` : facts ? `距上次重启 ${uptimeText(facts.uptimeHours)}` : '改动都能查到'}</h3>
          <p className="sm mut">
            {last ? `${day(last.timestamp)}${facts ? `，距上次重启 ${uptimeText(facts.uptimeHours)}` : ''}` : '关掉的启动项和后台程序都能恢复；删掉的文件不能找回。'}
          </p>
        </div>
        {longUp && (
          <button className="btn" onClick={onRestart}>
            <Power />
            建议重启一次
          </button>
        )}
        <button className="btn" onClick={() => onOpen('rollback')}>
          {last ? '查看和撤回' : '看更改记录'}
        </button>
      </section>
    </div>
  );
};

// Checking. The scan reports no progress of its own, so only the time is shown. --------
const Checking: React.FC<{ onCancel: () => void }> = ({ onCancel }) => {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const looking: [React.ReactNode, string][] = [
    [<Power key="i" />, '开机启动的程序'],
    [<Activity key="i" />, '后台在运行的程序'],
    [<Trash2 key="i" />, '能清理的文件'],
    [<SlidersHorizontal key="i" />, '系统设置和硬盘']
  ];
  return (
    <div className="flight">
      <section className="tile lead !p-7 !gap-4" role="status">
        <div className="row between wrap">
          <div>
            <h1>正在体检</h1>
            <p>只看不改，可以随时停下。</p>
          </div>
          <button className="btn big" onClick={onCancel}>
            <X />
            停止体检
          </button>
        </div>
        <p className="num hero-num" aria-hidden="true">
          {secs}
          <small>秒</small>
        </p>
        <div className="bar tall busy" aria-hidden="true">
          <i />
        </div>
        <p className="sm mut">{secs < 20 ? '一般 10 秒左右' : '这台电脑读得慢一些，请再等一下'}</p>
      </section>
      <div className="tg steps4">
        {looking.map(([icon, label]) => (
          <section key={label} className="tile step">
            {icon}
            <div>
              <h3>{label}</h3>
              <p className="sm mut">正在看</p>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

const Failed: React.FC<Props> = ({ busy, onCheck, onCancel }) => {
  const facts = useQuickFacts();
  return (
    <div className="tg calm">
      <section className="tile alarm">
        <AlertCircle className="badt" />
        <h1>体检没做完</h1>
        <p>
          检查电脑时出了问题，没能看完。<b>体检只读取信息，不会改动你的电脑。</b>
        </p>
        <p>先点“再试一次”。如果还是不行，重启电脑后再试。</p>
        <div className="row wrap">
          <button className="btn pri big" onClick={onCheck} disabled={busy}>
            <RefreshCw />
            再试一次
          </button>
          <button className="btn big" onClick={onCancel}>
            返回首页
          </button>
        </div>
      </section>
      <div className="col">{facts && <SpaceTiles freeRam={facts.freeRamGb} totalRam={facts.totalRamGb} cFree={facts.cFreeGb} cTotal={facts.cTotalGb} />}</div>
    </div>
  );
};

// 2. The verdict ----------------------------------------------------------------
const GROUP_TEXT: Record<PlanKind, { title: (n: number) => string; note: string }> = {
  runaway: { title: (n) => `结束 ${n} 个占用过高的程序`, note: '没保存的内容会丢失，请先确认。' },
  background: { title: (n) => `拦住 ${n} 个后台程序`, note: '它们一直在后台运行。软件不会卸载。' },
  startup: { title: (n) => `关掉 ${n} 个开机启动`, note: '程序还在，要用时照常打开。' }
};

const memLabel = (p: PlanProgram) => (p.memMb >= 1 ? fmtMb(p.memMb) : p.running ? '占用很小' : '没在运行');

const Group: React.FC<{ group: PlanGroup; choices: Choices; onTick: Props['onTick']; onIgnore: Props['onIgnore'] }> = ({ group, choices, onTick, onIgnore }) => {
  const [open, setOpen] = useState(false);
  const ticked = group.programs.filter((p) => isTicked(p, choices));
  const text = GROUP_TEXT[group.kind];
  const shown = group.programs.slice(0, 4);
  const max = Math.max(1, ...group.programs.map((p) => p.memMb));
  const all = ticked.length === group.programs.length;
  const spared = group.programs.filter((p) => p.optional && !isTicked(p, choices)).length;
  const title = text.title(ticked.length || group.programs.length);
  // The group box never ticks an optional program: those are chosen one by one, by name.
  const toggleAll = () => {
    const sure = group.programs.filter((p) => !p.optional);
    if (ticked.length > 0) onTick(ticked, false);
    else if (sure.length > 0) onTick(sure, true);
    else setOpen(true);
  };
  return (
    <section className={`tile${group.kind === 'runaway' ? ' irrev' : ''}`}>
      <div className="ghead">
        <Tick state={ticked.length === 0 ? false : all ? true : 'mixed'} label={title} onClick={toggleAll} />
        <div className="grow">
          <h2 className={ticked.length ? undefined : 'mut'}>{title}</h2>
          <p className="sm mut">{text.note}</p>
          {spared > 0 && <p className="sm warnt">{spared} 个没有替你勾选，看明细决定</p>}
        </div>
        {group.kind === 'runaway' ? (
          <span className="tag bad">
            <TriangleAlert />
            结束后不能撤回
          </span>
        ) : (
          <span className="tag ok">
            <Undo2 />
            可以撤回
          </span>
        )}
        <button className="btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? '收起' : '看明细'}
          {open ? <ChevronUp /> : <ChevronDown />}
        </button>
      </div>
      {open ? (
        <ul className="items">
          {group.programs.map((p) => (
            <li key={p.id} className="item">
              <Tick state={isTicked(p, choices)} label={`勾选 ${p.name}`} onClick={() => onTick([p], !isTicked(p, choices))} />
              <div className="grow">
                <div className="row wrap !gap-2">
                  <ProgramIcon name={p.name} path={p.iconPath} size={20} />
                  <h3>{p.name}</h3>
                  <span className="tag">{memLabel(p)}</span>
                </div>
                <div className="mt-1.5 mb-1 max-w-[420px]">
                  <Bar value={p.memMb} max={max} hi={isTicked(p, choices)} />
                </div>
                {p.note && <p className="sm mut">{p.note}</p>}
                {p.actions[0] && (
                  <p className="sm">
                    <span className="mut">处理后会怎样：</span>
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
      ) : (
        <div className="lanes indent">
          {shown.map((p) => (
            <Lane key={p.id} name={p.name} value={p.memMb} max={max} label={memLabel(p)} hi={isTicked(p, choices)} />
          ))}
          {group.programs.length > shown.length && <p className="sm mut">另外 {group.programs.length - shown.length} 个</p>}
        </div>
      )}
    </section>
  );
};

const CleanGroup: React.FC<{ d: Diagnosis; report: SystemScanReport; clean: boolean; onClean: Props['onClean']; onOpen: Props['onOpen'] }> = ({ d, report, clean, onClean, onOpen }) => {
  const files = report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin && c.sizeMb >= 1);
  const tone = (n: number) => (clean ? 'khi' : `k${1 + (n % 3)}`);
  return (
    <section className="tile irrev">
      <div className="ghead">
        <Tick state={clean} label={`清理 ${fmtMb(d.cleanMb)} 临时文件`} onClick={() => onClean(!clean)} />
        <div className="grow">
          <h2 className={clean ? undefined : 'mut'}>清理 {fmtMb(d.cleanMb)} 临时文件</h2>
          <p className="sm mut">删掉后不能找回，所以默认不勾选。</p>
        </div>
        <span className="tag bad">
          <TriangleAlert />
          删了不能撤回
        </span>
        <button className="btn" onClick={() => onOpen('temp')}>
          看明细
        </button>
      </div>
      <div className="col indent !gap-2">
        <SegBar label="可清理文件的构成" parts={files.map((c, n) => ({ key: c.id, value: c.sizeMb, tone: tone(n), title: `${c.name} ${fmtMb(c.sizeMb)}` }))} />
        <div className="legend">
          {files.map((c, n) => (
            <span key={c.id}>
              <i className={`key ${tone(n)}`} />
              {c.name} {fmtMb(c.sizeMb)}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
};

const AdviceTile: React.FC<{ advice: Advice; onRestart: () => void }> = ({ advice, onRestart }) => (
  <section className="tile !flex-row items-center flex-wrap">
    <Info />
    <p className="grow min-w-[200px]">{advice.text}</p>
    {advice.button && (
      <button className="btn" onClick={() => (advice.id === 'restart' ? onRestart() : window.iguard.openSettings(advice.id === 'power' ? 'power' : 'animations'))}>
        {advice.button}
      </button>
    )}
  </section>
);

/** Startup programs as one strip before and after; the mint pieces are the ones being switched off. */
const BeforeAfter: React.FC<{ before: BootProgram[]; after: BootProgram[]; off: Set<string>; labels: [string, string] }> = ({ before, after, off, labels }) => {
  const a = totalMb(before);
  const b = totalMb(after);
  const max = Math.max(a, b, 1);
  const parts = (list: BootProgram[], mark: boolean) => list.map((p) => ({ key: p.key, name: p.name, value: p.mb, hi: mark && off.has(p.key) }));
  return (
    <div className="col !gap-2">
      <div className="row between">
        <span className="sm">{labels[0]}</span>
        <b className="num">{fmtMb(a)}</b>
      </div>
      <Strip parts={parts(before, true)} max={max} label={`${labels[0]} ${fmtMb(a)}`} />
      <div className="row between">
        <span className="sm">{labels[1]}</span>
        <b className={`num${fmtMb(a) === fmtMb(b) ? '' : ' acct'}`}>{fmtMb(b)}</b>
      </div>
      <Strip parts={parts(after, false)} max={max} label={`${labels[1]} ${fmtMb(b)}`} />
    </div>
  );
};

const Verdict: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, choices, prefs, clean, onTick, onIgnore, onClean, onExecute, onCheck, onOpen, onRestart } = props;
  const d = diagnose(report, prefs);
  const plan = planOf(d, choices, clean);
  const boot = bootPrograms(report);
  useProgramIcons(d.groups.flatMap((g) => g.programs.map((p) => p.iconPath || '')));

  const stopping = new Set(plan.groups.filter((g) => g.kind !== 'runaway').flatMap((g) => g.programs.map((p) => p.programKey)));
  const after = boot.filter((p) => !stopping.has(p.key));
  const saved = totalMb(boot) - totalMb(after);
  const any = plan.actions.length > 0;
  // The disk and space verdicts already say what their alert says.
  const alerts = d.alerts.filter((a) => d.cause !== 'disk' && d.cause !== 'space' && a.id !== 'low_space');

  return (
    <div className="verdict">
      <section className="tile brief">
        <div>
          <h1 className={d.cause === 'disk' ? 'badt' : undefined}>{d.headline}</h1>
          <p className="sm mt-1.5">{d.sub}</p>
          <div className="row wrap mt-3.5">
            <button className="btn pri big" onClick={onExecute} disabled={!any}>
              <Zap />
              {any ? `处理勾选的 ${plan.things} 件事` : '请先在下面勾选'}
            </button>
            <button className="btn" onClick={onCheck}>
              <RefreshCw />
              重新体检
            </button>
          </div>
          <p className="sm mut mt-2">现在还什么都没改。处理前会先备份设置。</p>
        </div>
        {totalMb(boot) >= 1 ? (
          <div className="col !gap-2">
            <BeforeAfter before={boot} after={after} off={stopping} labels={['开机启动的程序现在占着', '按现在的勾选处理后']} />
            <p className="sm">
              开机启动 <b className="num">{d.startCount}</b> 个变成 <b className="num">{plan.startAfter}</b> 个
              {saved >= 1 && (
                <>
                  ，<b className="acct">薄荷色</b>那几段一共 <b className="num">{fmtMb(saved)}</b>
                </>
              )}
              。
            </p>
          </div>
        ) : (
          <div className="col !gap-2">
            <p className="sm">
              开机启动 {d.startCount} 个，处理后 {plan.startAfter} 个。
            </p>
            <Bar value={d.memory.total - d.memory.free} max={d.memory.total} tall />
            <p className="sm mut">
              内存可用 {fmtMb(d.memory.free)}，一共 {fmtMb(d.memory.total)}
            </p>
          </div>
        )}
      </section>
      <div className="groups">
        {d.groups.map((g) => (
          <Group key={g.kind} group={g} choices={choices} onTick={onTick} onIgnore={onIgnore} />
        ))}
        {d.cleanActions.length > 0 && <CleanGroup d={d} report={report} clean={clean} onClean={onClean} onOpen={onOpen} />}
        {alerts.map((a) => (
          <section key={a.id} className="tile alarm !flex-row items-center">
            <TriangleAlert className="badt" />
            <p className="grow">
              {a.title}。{a.description}
            </p>
          </section>
        ))}
        {d.advice.map((a) => (
          <AdviceTile key={a.id} advice={a} onRestart={onRestart} />
        ))}
      </div>
    </div>
  );
};

// 5. Nothing to fix -------------------------------------------------------------
const Healthy: React.FC<Props & { report: SystemScanReport }> = ({ report, prefs, onCheck, onDone, onOpen, onRestart }) => {
  const d = diagnose(report, prefs);
  const boot = bootPrograms(report);
  return (
    <div className="tg calm">
      <section className="tile lead">
        <CircleCheck className="acct !w-9 !h-9" />
        <h1>{d.headline}</h1>
        <p>{d.sub}</p>
        <div className="row wrap">
          <button className="btn pri big" onClick={onDone}>
            <Check />
            好的
          </button>
          <button className="btn big" onClick={onCheck}>
            <RefreshCw />
            再体检一次
          </button>
        </div>
        <p className="sm mut">
          开机启动 {d.startCount} 个 · 异常占用{d.hiddenRunaway > 0 ? ` ${d.hiddenRunaway} 个已忽略` : '没有'} · C 盘剩余 {Math.round(report.hardware.cFreeGb)} GB
        </p>
        <div className="row wrap">
          <span className="sm mut">还是觉得卡的话：</span>
          <button className="btn" onClick={() => onOpen('services')}>
            看现在谁在占用
          </button>
          {d.cleanMb >= 1 && (
            <button className="btn" onClick={() => onOpen('temp')}>
              清理 {fmtMb(d.cleanMb)} 临时文件
            </button>
          )}
        </div>
      </section>
      <div className="col">
        {boot.length > 0 && <BootTile programs={boot} title={`开机时有 ${boot.length} 个程序自动启动`} note="条越长，现在占的内存越多。" />}
        <SpaceTiles freeRam={report.hardware.freeRamGb} totalRam={report.hardware.totalRamGb} cFree={report.hardware.cFreeGb} cTotal={report.hardware.cTotalGb} />
        {d.advice.map((a) => (
          <AdviceTile key={a.id} advice={a} onRestart={onRestart} />
        ))}
      </div>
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
  if (!admin && run.cleaned) parts.push('清理临时文件');
  return parts.join('，');
};

const UacPicture: React.FC = () => (
  <div aria-hidden="true" className="w-[340px] max-w-full rounded-lg overflow-hidden bg-white text-[#111]">
    <div className="px-4 py-3 bg-[#0b4f8a] text-white font-semibold row">
      <Shield />
      用户账户控制
    </div>
    <div className="p-4">
      <p>你要允许此应用对你的设备进行更改吗？</p>
      <p className="font-semibold mt-2">Windows PowerShell</p>
      <div className="grid grid-cols-2 gap-2.5 mt-4">
        <span className="h-9 rounded bg-[#d4e8fa] font-bold flex items-center justify-center ring-2 ring-[#0b4f8a]">是</span>
        <span className="h-9 rounded bg-[#e6e6e6] flex items-center justify-center">否</span>
      </div>
    </div>
  </div>
);

const Working: React.FC<{ run: Run }> = ({ run }) => {
  const userText = describe(run, false);
  const adminText = describe(run, true);
  const both = Boolean(userText && adminText);
  const steps: { id: ExecStep; title: string }[] = [
    { id: 'backup', title: '备份现在的设置' },
    // Both halves can read the same, so say which one asks for permission.
    ...(userText ? [{ id: 'user' as ExecStep, title: both ? `${userText}（直接完成）` : userText }] : []),
    ...(adminText ? [{ id: 'admin' as ExecStep, title: both ? `${adminText}（需要管理员确认）` : adminText }] : [])
  ];
  // With nothing to do unprompted, the "user" stage passes straight to the prompt.
  const at = run.step === 'done' ? steps.length : Math.max(0, steps.findIndex((s) => s.id === (run.step === 'user' && !userText ? 'admin' : run.step)));
  const current = steps[Math.min(at, steps.length - 1)];
  const asking = current.id === 'admin' && run.step !== 'done';
  return (
    <div className="flight">
      <section className="tile lead !p-7">
        <h1>{run.step === 'done' ? '正在确认结果…' : '正在处理，请别关窗口'}</h1>
        <p>处理完会再检查一次，大约半分钟。</p>
        <p className="num big-num">
          {at}
          <small>/ {steps.length} 步完成</small>
        </p>
        <Bar value={at} max={steps.length} hi tall />
      </section>
      <section className="tile" role="status">
        <ul className="runlist">
          {steps.map((s, i) => {
            const state = i < at ? 'done' : i === at ? 'doing' : 'todo';
            return (
              <li key={s.id} className={state} aria-current={state === 'doing' ? 'step' : undefined}>
                {state === 'done' ? <CircleCheck /> : state === 'doing' ? <Spin /> : <CircleDashed />}
                <span className="grow">{s.title}</span>
                <span className="sm">{state === 'done' ? '完成' : state === 'doing' ? '进行中' : '等待'}</span>
              </li>
            );
          })}
        </ul>
      </section>
      {asking && (
        <section className="tile !flex-row flex-wrap items-center !gap-6" role="status">
          <div className="grow min-w-[240px]">
            <h2>在 Windows 弹出的窗口里点「是」</h2>
            <p className="mt-1.5 mut">
              程序名会显示 Windows PowerShell，这是正常的。点「否」只跳过这一步{userText ? '，前面做完的保留' : ''}。
            </p>
            <p className="sm mut mt-1">旁边是示意图。</p>
          </div>
          <UacPicture />
        </section>
      )}
    </div>
  );
};

// 4. Result ---------------------------------------------------------------------
const Figure: React.FC<{ label: string; from: string; to: string }> = ({ label, from, to }) => (
  <li>
    <span className="grow">{label}</span>
    <span className="num mut">{from}</span>
    <span className="mut">→</span>
    <b className="num">{to}</b>
  </li>
);

const Result: React.FC<Props & { report: SystemScanReport; run: Run }> = ({ report, run, prefs, undoing, onUndo, onDone, onRestart, onOpen }) => {
  const before = diagnose(run.before, prefs);
  const after = diagnose(report, prefs);

  const { done, missed, off } = outcomeOf(run.groups, run.before, report);
  const switchedOff = done.filter((d) => d.kind === 'startup');
  const backBefore = before.groups.find((g) => g.kind === 'background')?.programs.length ?? 0;
  const backAfter = after.groups.find((g) => g.kind === 'background')?.programs.length ?? 0;
  const cleanedGain = report.hardware.cFreeGb - run.before.hardware.cFreeGb;
  const changed = done.length > 0 || cleanedGain > 0.05;
  const error = run.result?.error;

  const bootBefore = bootPrograms(run.before);
  // Programs switched off keep running until the restart, so the "after" strip is what remains set to start.
  const bootAfter = bootPrograms(report).filter((p) => !off.has(p.key));
  const saved = totalMb(bootBefore.filter((p) => off.has(p.key)));

  const hero = !changed
    ? null
    : saved >= 1
      ? { label: switchedOff.length > 0 ? '重启后开机程序约少占' : '约腾出内存', value: fmtMb(saved) }
      : cleanedGain > 0.05
        ? { label: 'C 盘多出', value: `${cleanedGain.toFixed(1)} GB` }
        : { label: '一共改了', value: `${done.length} 项` };
  const snapshot = run.result?.snapshotId;

  return (
    <div className="tg result">
      <section className="tile lead !p-6 !gap-4">
        <h1>{error ? (changed ? '处理了一部分' : '没有处理成功') : '处理好了'}</h1>
        {error && (
          <p role="alert" className="warnt">
            {error}
          </p>
        )}
        {hero && (
          <div>
            <p>{hero.label}</p>
            <p className="num hero-num">{hero.value}</p>
          </div>
        )}
        <div className="row wrap">
          <button className="btn pri big" onClick={onDone}>
            <Check />
            完成
          </button>
          {snapshot && changed && (
            <button className="btn" onClick={() => onUndo(snapshot)} disabled={undoing}>
              <Undo2 />
              {undoing ? '撤销中…' : '撤销这次处理'}
            </button>
          )}
          {switchedOff.length > 0 && (
            <button className="btn" onClick={onRestart}>
              <Power />
              现在重启
            </button>
          )}
        </div>
        <p className="sm mut">
          {!changed ? '什么都没有改动，电脑和处理前一样。' : switchedOff.length > 0 ? '重启一次电脑，开机部分的效果才会完全出来。' : '改动已经生效。'}
          {changed && cleanedGain > 0.05 ? '清掉的文件不能找回。' : ''}
        </p>
        {changed && totalMb(bootBefore) >= 1 && <BeforeAfter before={bootBefore} after={bootAfter} off={off} labels={['处理前开机启动的程序占', '现在设置为开机启动的占']} />}
      </section>
      <div className="col">
        <section className="tile">
          <h2>{changed ? `改了什么（${done.length + (cleanedGain > 0.05 ? 1 : 0)} 项）` : '没有改动'}</h2>
          <ul className="list">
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
            {cleanedGain > 0.05 && (
              <li>
                <span className="tag ok">
                  <Check />
                </span>
                <div className="grow">
                  <h3>临时文件</h3>
                  <p className="sm mut">已经清理</p>
                </div>
              </li>
            )}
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
          </ul>
        </section>
        {changed && (
          <section className="tile">
            <ul className="list">
              <Figure label="开机启动的程序" from={`${before.startCount} 个`} to={`${after.startCount} 个`} />
              {backBefore > 0 && <Figure label="建议拦住的后台程序" from={`${backBefore} 个`} to={`${backAfter} 个`} />}
              <Figure label="可用内存" from={fmtMb(before.memory.free)} to={fmtMb(after.memory.free)} />
              {cleanedGain > 0.05 && <Figure label="C 盘可用" from={`${run.before.hardware.cFreeGb.toFixed(1)} GB`} to={`${report.hardware.cFreeGb.toFixed(1)} GB`} />}
            </ul>
          </section>
        )}
        {snapshot && changed && (
          <section className="tile !flex-row items-center flex-wrap">
            <CircleHelp />
            <div className="grow">
              <h3>之后有软件不正常？</h3>
              <p className="sm mut">去更改记录里把它恢复。</p>
            </div>
            <button className="btn" onClick={() => onOpen('rollback')}>
              去更改记录
            </button>
          </section>
        )}
      </div>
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
  return d.groups.length === 0 && d.cause !== 'disk' && d.cause !== 'memory' && d.cause !== 'space' ? (
    <Healthy {...props} report={report} />
  ) : (
    <Verdict {...props} report={report} />
  );
};
