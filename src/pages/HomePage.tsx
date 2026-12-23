import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, HardDrive, Info, Layers, MemoryStick, Power, TriangleAlert } from 'lucide-react';
import type { ExecStep, QuickFacts, SnapshotRecord, SystemScanReport } from '../../electron/engine/types';
import { diagnose, isTicked, planOf, type Advice, type Choices, type Diagnosis, type MemorySplit, type PlanGroup, type PlanKind, type PlanProgram, type Prefs } from '../lib/diagnose';
import { MemoryBar, Legend, fmtGb, type Segment } from '../components/MemoryBar';
import { ProgramIcon, useProgramIcons } from '../components/ProgramIcon';
import { fmtMb } from '../components/ProcessRanking';
import { btnGhost, btnPrimary, checkbox, panel } from '../components/ui';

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
  onExecute: () => void;
  onUndo: (snapshotId: string) => void;
  onDone: () => void;
  onRestart: () => void;
  onOpen: (page: 'services' | 'temp' | 'rollback') => void;
}

const title = 'font-display font-bold leading-tight';
const linkBtn = 'inline-flex items-center gap-0.5 h-8 px-1 text-accent whitespace-nowrap cursor-pointer hover:underline';
const bigBtn = `${btnPrimary} !h-12 !px-8 !text-base`;
const fineLine = 'text-[13px] text-mute';

const Badge: React.FC<{ tone?: 'ok' | 'warn' }> = ({ tone = 'ok' }) => (
  <span
    className={`w-14 h-14 shrink-0 rounded-full flex items-center justify-center ${tone === 'ok' ? 'bg-okbg text-ok' : 'bg-warnbg text-warn'}`}
    aria-hidden="true"
  >
    {tone === 'ok' ? <Check className="w-7 h-7" strokeWidth={2.6} /> : <TriangleAlert className="w-7 h-7" />}
  </span>
);

const Head: React.FC<{ headline: string; sub: string; badge?: 'ok' | 'warn' }> = ({ headline, sub, badge }) => (
  <div className="flex items-center gap-[18px]">
    {badge && <Badge tone={badge} />}
    <div className="min-w-0">
      <h1 className={`${title} text-[32px]`}>{headline}</h1>
      <p className="mt-1.5 text-base text-mute">{sub}</p>
    </div>
  </div>
);

const segmentsOf = (m: MemorySplit, backLabel = '一直在后台的'): Segment[] => [
  { kind: 'used', mb: m.used, label: '系统和正在用的' },
  { kind: 'boot', mb: m.boot, label: '开机启动的程序', strong: true },
  { kind: 'back', mb: m.back, label: backLabel, strong: true },
  { kind: 'free', mb: m.free, label: '可用' }
];

// 1. Before the check ---------------------------------------------------------
const Fact: React.FC<{ icon: React.ReactNode; label: string; value: string; note: React.ReactNode }> = ({ icon, label, value, note }) => (
  <div className="flex items-center gap-3.5 px-[22px] py-4 border-t border-line">
    <span className="text-mute" aria-hidden="true">
      {icon}
    </span>
    <div className="flex-1">
      <div className={fineLine}>{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
    <span className={`${fineLine} text-right`}>{note}</span>
  </div>
);

const Idle: React.FC<Props> = ({ snapshots, onCheck, onOpen, onRestart }) => {
  const [facts, setFacts] = useState<QuickFacts | null>(null);
  useEffect(() => {
    window.iguard.quickFacts().then(setFacts).catch(() => {});
  }, []);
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
        .join('，')
    : '';
  const days = facts ? Math.floor(facts.uptimeHours / 24) : 0;
  const lowDisk = facts && facts.cTotalGb > 0 && (facts.cFreeGb < 20 || facts.cFreeGb / facts.cTotalGb < 0.08);

  return (
    <>
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-10 xl:gap-14 items-center content-center">
        <div>
          <h1 className={`${title} text-[46px] xl:text-[52px]`}>电脑变慢了？</h1>
          <p className="mt-4 text-xl leading-relaxed text-mute max-w-[22em]">体检一次，告诉你慢在哪里，再替你处理掉。</p>
          <button onClick={onCheck} className={`${btnPrimary} mt-9 !h-[60px] !px-16 !text-lg !rounded-lg`}>
            开始体检
          </button>
          <p className={`${fineLine} mt-3.5`}>大约 10 秒。体检只读取信息，不改动任何东西。</p>
        </div>
        {facts && (
          <section className={`${panel} overflow-hidden`} aria-label="这台电脑现在">
            <h2 className="px-[22px] py-4 text-sm font-semibold">这台电脑现在</h2>
            <Fact icon={<MemoryStick className="w-[22px] h-[22px]" />} label="可用内存" value={`${facts.freeRamGb} GB`} note={`共 ${Math.round(facts.totalRamGb)} GB`} />
            {facts.cTotalGb > 0 && (
              <Fact
                icon={<HardDrive className="w-[22px] h-[22px]" />}
                label="C 盘剩余"
                value={`${Math.round(facts.cFreeGb)} GB`}
                note={
                  <>
                    共 {Math.round(facts.cTotalGb)} GB
                    {lowDisk && <span className="block text-warn font-semibold">快满了</span>}
                  </>
                }
              />
            )}
            <Fact
              icon={<Power className="w-[22px] h-[22px]" />}
              label="距上次重启"
              value={days >= 1 ? `${days} 天` : `${Math.max(1, Math.round(facts.uptimeHours))} 小时`}
              note={
                days >= 7 ? (
                  <button onClick={onRestart} className={linkBtn}>
                    建议重启一次
                  </button>
                ) : (
                  '不用重启'
                )
              }
            />
          </section>
        )}
      </div>
      {last && (
        <section className={`${panel} mt-6 flex items-center gap-4 px-[22px] py-3.5`}>
          <span className="w-9 h-9 shrink-0 rounded-full bg-okbg text-ok flex items-center justify-center" aria-hidden="true">
            <Check className="w-[18px] h-[18px]" strokeWidth={2.4} />
          </span>
          <div className="flex-1 min-w-0">
            <div className="font-semibold">上次处理：{new Date(last.timestamp).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</div>
            <div className={`${fineLine} truncate`}>{did || last.summary}</div>
          </div>
          <button onClick={() => onOpen('rollback')} className={linkBtn}>
            有软件不正常？查看和撤销
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </section>
      )}
    </>
  );
};

const Checking: React.FC = () => {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center" role="status">
      <h1 className={`${title} text-[32px]`}>正在体检…</h1>
      <p className="mt-2 text-base text-mute">正在看开机启动、后台程序、内存和硬盘。只读取，不改动。</p>
      <div className="mt-8 w-[420px] max-w-full h-1.5 rounded-full bg-track overflow-hidden" aria-hidden="true">
        <div className="h-full w-1/3 rounded-full bg-accent rg-sweep" />
      </div>
      <p className={`${fineLine} mt-3`}>
        {secs < 20 ? `已经 ${secs} 秒，一般 10 秒左右` : `已经 ${secs} 秒。这台电脑读得慢一些，请再等一下`}
      </p>
    </div>
  );
};

// 2. The verdict --------------------------------------------------------------
const GROUP_TEXT: Record<PlanKind, { title: (n: number) => string; note: string }> = {
  runaway: { title: (n) => `结束 ${n} 个占用过高的程序`, note: '没保存的内容会丢失，请先确认。' },
  background: { title: (n) => `拦住 ${n} 个后台程序`, note: '它们一直在后台运行。软件不会卸载。' },
  startup: { title: (n) => `关掉 ${n} 个开机启动`, note: '程序还在，要用时照常打开。' }
};

const Group: React.FC<{ group: PlanGroup; choices: Choices; onTick: Props['onTick']; onIgnore: Props['onIgnore']; first: boolean }> = ({ group, choices, onTick, onIgnore, first }) => {
  const [open, setOpen] = useState(false);
  const ticked = group.programs.filter((p) => isTicked(p, choices));
  const text = GROUP_TEXT[group.kind];
  const shown = ticked.slice(0, 3);
  const all = ticked.length === group.programs.length;
  const spared = group.programs.filter((p) => p.optional && !isTicked(p, choices)).length;
  // The group box never ticks an optional program: those are chosen one by one, by name.
  const toggleAll = () => {
    const sure = group.programs.filter((p) => !p.optional);
    if (ticked.length > 0) onTick(ticked, false);
    else if (sure.length > 0) onTick(sure, true);
    else setOpen(true);
  };
  return (
    <div className={`px-[22px] py-4 ${first ? '' : 'border-t border-line'}`}>
      <div className="flex gap-3.5">
        <input
          type="checkbox"
          checked={ticked.length > 0}
          ref={(el) => {
            if (el) el.indeterminate = ticked.length > 0 && !all;
          }}
          onChange={toggleAll}
          aria-label={text.title(ticked.length || group.programs.length)}
          className={`${checkbox} !w-5 !h-5 mt-0.5`}
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-3">
            <span className={`flex-1 text-base font-semibold ${ticked.length ? '' : 'text-mute'}`}>{text.title(ticked.length || group.programs.length)}</span>
            <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className={linkBtn}>
              {open ? '收起' : '明细'}
              {open ? <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          </div>
          <div className={fineLine}>{text.note}</div>
          {open ? (
            <ul className="mt-2.5 rounded-lg border border-line divide-y divide-line max-h-64 overflow-y-auto">
              {group.programs.map((p) => (
                <li key={p.id} className="flex items-center hover:bg-hover">
                  <label className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 cursor-pointer">
                    <input type="checkbox" checked={isTicked(p, choices)} onChange={(e) => onTick([p], e.target.checked)} className={checkbox} />
                    <ProgramIcon name={p.name} path={p.iconPath} />
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{p.name}</span>
                      {p.note && <span title={p.note} className="block truncate text-xs text-mute">{p.note}</span>}
                    </span>
                    <span className="text-[13px] text-mute whitespace-nowrap">{p.memMb > 0 ? fmtMb(p.memMb) : p.running ? '' : '现在没在运行'}</span>
                  </label>
                  <button onClick={() => onIgnore(p)} aria-label={`以后别再建议 ${p.name}`} className="shrink-0 mr-2 px-2 h-7 rounded-[5px] text-xs text-mute whitespace-nowrap cursor-pointer hover:bg-sel hover:text-fg">
                    别再建议
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              {shown.map((p) => (
                <span key={p.id} className="flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-lg border border-line bg-bg text-[13px] max-w-[240px]">
                  <ProgramIcon name={p.name} path={p.iconPath} size={20} />
                  <span className="truncate">{p.name}</span>
                  {p.memMb >= 1 && <span className="text-mute whitespace-nowrap">{fmtMb(p.memMb)}</span>}
                </span>
              ))}
              {ticked.length > shown.length && <span className={fineLine}>另外 {ticked.length - shown.length} 个</span>}
              {ticked.length === 0 && spared === 0 && <span className={fineLine}>这一项不处理</span>}
            </div>
          )}
          {!open && spared > 0 && <div className={`${fineLine} mt-2`}>{spared} 个没有替你勾选，点「明细」查看</div>}
        </div>
      </div>
    </div>
  );
};

const Gain: React.FC<{ label: string; from: string; to: string; changed: boolean }> = ({ label, from, to, changed }) => (
  <div className="py-3.5 border-t border-line">
    <div className={fineLine}>{label}</div>
    <div className="flex items-baseline gap-2.5">
      {changed && (
        <>
          <span className="text-xl text-mute">{from}</span>
          <ChevronRight className="w-4 h-4 self-center text-mute" aria-label="变为" />
        </>
      )}
      <span className="font-display text-[32px] leading-tight font-bold">{to}</span>
    </div>
  </div>
);

const AdviceLine: React.FC<{ advice: Advice; onRestart: () => void }> = ({ advice, onRestart }) => (
  <div className="flex items-center gap-2.5 text-[13px] text-mute">
    <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
    <span className="flex-1">{advice.text}</span>
    {advice.button && (
      <button
        onClick={() => (advice.id === 'restart' ? onRestart() : window.iguard.openSettings(advice.id === 'power' ? 'power' : 'animations'))}
        className={linkBtn}
      >
        {advice.button}
      </button>
    )}
  </div>
);

const CleanOption: React.FC<{ d: Diagnosis; clean: boolean; onClean: Props['onClean']; onOpen: Props['onOpen'] }> = ({ d, clean, onClean, onOpen }) => (
  <div className="flex items-center gap-3.5 px-[22px] py-3 rounded-lg border border-dashed border-line2">
    <input type="checkbox" checked={clean} onChange={(e) => onClean(e.target.checked)} aria-label={`清理 ${fmtMb(d.cleanMb)} 临时文件`} className={`${checkbox} !w-5 !h-5`} />
    <div className="flex-1">
      <div className="font-semibold">顺便清理 {fmtMb(d.cleanMb)} 临时文件</div>
      <div className="text-[13px] text-warn">删除后不能撤销，所以默认不勾选</div>
    </div>
    <button onClick={() => onOpen('temp')} className={linkBtn}>
      明细
      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
  </div>
);

const Verdict: React.FC<Props & { report: SystemScanReport }> = (props) => {
  const { report, choices, prefs, clean, onTick, onIgnore, onClean, onExecute, onCheck, onOpen, onRestart } = props;
  const d = diagnose(report, prefs);
  const plan = planOf(d, choices, clean);
  useProgramIcons(d.groups.flatMap((g) => g.programs.map((p) => p.iconPath || '')));
  const bar = segmentsOf(d.memory);
  const startupBefore = `${d.startCount} 个`;
  const freeAfter = d.memory.free + plan.freedNowMb;

  return (
    <>
      <Head headline={d.headline} sub={d.sub} badge={d.cause === 'disk' ? 'warn' : undefined} />
      <div className="mt-5">
        <MemoryBar segments={bar} total={d.memory.total} />
        <Legend segments={bar} />
      </div>
      <div className="flex-1 grid grid-cols-1 md:grid-cols-[1fr_250px] lg:grid-cols-[1fr_300px] gap-5 mt-5 items-stretch">
        <div className="flex flex-col gap-3 min-w-0">
          {d.groups.length > 0 && (
            <section className={`${panel} overflow-hidden`} aria-label="建议处理">
              {d.groups.map((g, i) => (
                <Group key={g.kind} group={g} choices={choices} onTick={onTick} onIgnore={onIgnore} first={i === 0} />
              ))}
            </section>
          )}
          {d.cleanActions.length > 0 && <CleanOption d={d} clean={clean} onClean={onClean} onOpen={onOpen} />}
        </div>
        <section className={`${panel} px-[22px] py-5 flex flex-col`} aria-label="处理后预计">
          <h2 className="text-sm font-semibold mb-2.5">处理后预计</h2>
          <Gain label="开机启动的程序" from={startupBefore} to={`${plan.startAfter} 个`} changed={plan.startAfter !== d.startCount} />
          <Gain label="可用内存" from={(d.memory.free / 1024).toFixed(1)} to={fmtGb(freeAfter)} changed={plan.freedNowMb >= 50} />
          <div className="flex-1" />
          <button onClick={onExecute} disabled={plan.actions.length === 0} className={`${bigBtn} w-full mt-3`}>
            {plan.actions.length === 0 ? '没有勾选任何项' : `处理这 ${plan.things} 件事`}
          </button>
          <p className={`${fineLine} mt-2.5 text-center`}>
            {plan.actions.some((a) => a.kind === 'clean_cache') ? '启动项和后台改动可以撤销' : '先自动备份，随时可以撤销'}
          </p>
        </section>
      </div>
      {/* Advice on the left, the second check on the right, on one line when there is room. */}
      <div className="mt-4 flex items-end gap-4">
        <div className="flex-1 min-w-0 space-y-1">
          {d.alerts
            .filter((a) => d.cause !== 'disk' && d.cause !== 'space' && a.id !== 'low_space')
            .map((a) => (
              <div key={a.id} className="flex items-center gap-2.5 text-[13px] text-warn">
                <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                {a.title}。{a.description}
              </div>
            ))}
          {d.advice.map((a) => (
            <AdviceLine key={a.id} advice={a} onRestart={onRestart} />
          ))}
        </div>
        <button onClick={onCheck} className={linkBtn}>
          重新体检
        </button>
      </div>
    </>
  );
};

// 5. Nothing to fix -----------------------------------------------------------
const NextCard: React.FC<{ icon: React.ReactNode; title: string; desc: string; action: string; onClick: () => void }> = (p) => (
  <section className={`${panel} px-6 py-5 flex flex-col`}>
    <span className="text-accent" aria-hidden="true">
      {p.icon}
    </span>
    <div className="mt-3 text-base font-semibold">{p.title}</div>
    <p className={`${fineLine} mt-1 mb-3 flex-1`}>{p.desc}</p>
    <div>
      <button onClick={p.onClick} className={linkBtn}>
        {p.action}
        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  </section>
);

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <div className={fineLine}>{label}</div>
    <div className="font-display text-[28px] font-bold leading-tight">{value}</div>
  </div>
);

const Clean: React.FC<Props & { report: SystemScanReport }> = ({ report, prefs, onCheck, onOpen, onRestart }) => {
  const d = diagnose(report, prefs);
  const bar = segmentsOf(d.memory);
  return (
    <>
      <Head headline={d.headline} sub={d.sub} badge="ok" />
      <div className="mt-8">
        <MemoryBar segments={bar} total={d.memory.total} />
        <Legend segments={bar} />
      </div>
      <div className="flex flex-wrap gap-x-10 gap-y-3 mt-6 py-4 border-y border-line">
        <Stat label="开机启动" value={`${d.startCount} 个`} />
        <Stat label="异常占用" value={d.hiddenRunaway > 0 ? `${d.hiddenRunaway} 个已忽略` : '没有'} />
        <Stat label="C 盘剩余" value={`${Math.round(report.hardware.cFreeGb)} GB`} />
      </div>
      <h2 className="mt-8 mb-3 text-base font-semibold">如果用起来还是觉得卡</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <NextCard icon={<Layers className="w-6 h-6" />} title="卡的那一刻来看看" desc="能看到当时是哪个程序在占用，比事后体检准。" action="看现在的占用" onClick={() => onOpen('services')} />
        {d.cleanMb >= 1 && (
          <NextCard
            icon={<HardDrive className="w-6 h-6" />}
            title={`清理 ${fmtMb(d.cleanMb)} 临时文件`}
            desc="可以清，但对速度几乎没有帮助。"
            action="去清理"
            onClick={() => onOpen('temp')}
          />
        )}
      </div>
      <div className="mt-4 space-y-1">
        {d.advice.map((a) => (
          <AdviceLine key={a.id} advice={a} onRestart={onRestart} />
        ))}
      </div>
      <div className="flex-1" />
      <div className="flex justify-end">
        <button onClick={onCheck} className={btnGhost}>
          重新体检
        </button>
      </div>
    </>
  );
};

// 3. Working ------------------------------------------------------------------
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

const Step: React.FC<{ state: 'done' | 'now' | 'wait'; title: string; desc: string; last: boolean }> = ({ state, title: text, desc, last }) => (
  <li className="flex gap-4" aria-current={state === 'now' ? 'step' : undefined}>
    <div className="flex flex-col items-center">
      {state === 'done' ? (
        <span className="w-7 h-7 rounded-full bg-okbg text-ok flex items-center justify-center">
          <Check className="w-4 h-4" strokeWidth={2.6} />
        </span>
      ) : state === 'now' ? (
        <span className="w-7 h-7 rounded-full border-[3px] border-tint border-t-accent border-r-accent animate-spin" />
      ) : (
        <span className="w-7 h-7 rounded-full border-2 border-line2" />
      )}
      {!last && <span className={`w-0.5 flex-1 min-h-7 ${state === 'done' ? 'bg-ok' : 'bg-line'}`} />}
    </div>
    <div className={last ? '' : 'pb-5'}>
      <div className={`text-base ${state === 'now' ? 'font-bold' : 'font-semibold'} ${state === 'wait' ? 'text-mute' : ''}`}>{text}</div>
      <div className={fineLine}>{desc}</div>
    </div>
  </li>
);

const UacPicture: React.FC = () => (
  <div aria-hidden="true" className="mx-auto mt-5 w-[360px] max-w-full rounded-lg border border-line2 overflow-hidden bg-bg">
    <div className="px-[18px] py-3.5 bg-tint font-semibold">是否允许此应用对你的设备进行更改？</div>
    <div className="px-[18px] py-3.5">
      <div className="flex items-center gap-3">
        <ProgramIcon name=">" size={32} />
        <span className="font-semibold">Windows PowerShell</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 mt-4">
        <span className="h-9 rounded-[5px] bg-accent text-onaccent font-bold flex items-center justify-center ring-2 ring-accent ring-offset-4 ring-offset-bg">是</span>
        <span className="h-9 rounded-[5px] border border-line2 flex items-center justify-center">否</span>
      </div>
    </div>
  </div>
);

const Working: React.FC<{ run: Run }> = ({ run }) => {
  const userText = describe(run, false);
  const adminText = describe(run, true);
  const steps: { id: ExecStep; title: string }[] = [
    { id: 'backup', title: '备份现在的设置' },
    ...(userText ? [{ id: 'user' as ExecStep, title: userText }] : []),
    ...(adminText ? [{ id: 'admin' as ExecStep, title: adminText }] : [])
  ];
  // With nothing to do unprompted, the "user" stage passes straight to the prompt.
  const at = run.step === 'done' ? steps.length : Math.max(0, steps.findIndex((s) => s.id === (run.step === 'user' && !userText ? 'admin' : run.step)));
  const current = steps[Math.min(at, steps.length - 1)];
  const asking = current.id === 'admin' && run.step !== 'done';
  const d = diagnose(run.before);
  const bar = segmentsOf(d.memory);
  return (
    <>
      <Head
        headline={run.step === 'done' ? '正在确认结果…' : `正在处理，第 ${at + 1} 步，共 ${steps.length} 步`}
        sub="请不要关掉窗口。处理完会再检查一次，大约半分钟。"
      />
      <div className="mt-5">
        <MemoryBar segments={bar} total={d.memory.total} />
        <Legend segments={bar} />
      </div>
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-10 mt-9 items-start">
        <ol>
          {steps.map((s, i) => (
            <Step
              key={s.id}
              state={i < at ? 'done' : i === at ? 'now' : 'wait'}
              title={s.title}
              desc={i < at ? '已完成' : i > at ? '稍后' : s.id === 'admin' ? '需要你在弹出的窗口里确认' : '进行中'}
              last={i === steps.length - 1}
            />
          ))}
        </ol>
        {asking && (
          <section className={`${panel} px-7 py-6`} role="status">
            <div className="font-display text-xl font-bold">在 Windows 弹出的窗口里点「是」</div>
            <p className="mt-1.5 text-mute">程序名会显示 Windows PowerShell，这是正常的。</p>
            <UacPicture />
            <p className={`${fineLine} mt-4 text-center`}>示意图。点「否」只跳过这一步{userText ? '，前面做完的保留' : ''}。</p>
          </section>
        )}
      </div>
    </>
  );
};

// 4. Result -------------------------------------------------------------------
const Hero: React.FC<{ label: string; to: string; from: string; note: string }> = (p) => (
  <section className={`${panel} px-5 py-5`}>
    <div className="text-sm text-mute">{p.label}</div>
    <div className="mt-1.5 font-display text-[44px] font-bold leading-[1.1] whitespace-nowrap">{p.to}</div>
    <div className="mt-1 text-sm">
      原来 <b>{p.from}</b>
    </div>
    <div className={`${fineLine} mt-2.5`}>{p.note}</div>
  </section>
);

const Result: React.FC<Props & { report: SystemScanReport; run: Run }> = ({ report, run, prefs, undoing, onUndo, onDone, onRestart, onOpen }) => {
  const before = diagnose(run.before, prefs);
  const after = diagnose(report, prefs);

  const planned = (kind: PlanKind) => run.groups.find((g) => g.kind === kind)?.programs ?? [];
  // Programs whose startup entry is now off but which are still running until the next restart.
  const stillOn = new Set(report.startup.filter((s) => s.enabled).map((s) => s.id));
  const switchedOff = planned('startup').filter((p) => p.actions.every((a) => !stillOn.has(String(a.payload.startupId))));
  const laterMb = switchedOff.reduce((sum, p) => {
    const ids = new Set(p.actions.map((a) => String(a.payload.startupId)));
    const items = report.startup.filter((s) => ids.has(s.id) && !s.hasWindow);
    return sum + Math.max(0, ...items.map((s) => s.memMb));
  }, 0);

  const blockedDone = planned('background').filter((p) => !after.groups.some((g) => g.kind === 'background' && g.programs.some((q) => q.id === p.id)));
  const backBefore = before.groups.find((g) => g.kind === 'background')?.programs.length ?? 0;
  const backAfter = after.groups.find((g) => g.kind === 'background')?.programs.length ?? 0;
  const cleanedGain = report.hardware.cFreeGb - run.before.hardware.cFreeGb;

  const later = Math.min(laterMb, after.memory.used);
  const nowBar: Segment[] = [
    { kind: 'used', mb: after.memory.used - later, label: '系统和正在用的' },
    { kind: 'boot', mb: after.memory.boot, label: '保留的开机程序' },
    { kind: 'later', mb: later, label: '重启后不再自动占用', value: `约 ${fmtGb(later)}` },
    { kind: 'back', mb: after.memory.back, label: '还在后台的' },
    { kind: 'free', mb: after.memory.free, label: '可用' }
  ];
  const beforeBar = segmentsOf(before.memory);
  const changed = switchedOff.length + blockedDone.length > 0 || cleanedGain > 0.05 || planned('runaway').length > 0;
  const error = run.result?.error;

  const row = (label: string, segments: Segment[], split: MemorySplit) => (
    <div className="grid grid-cols-[56px_1fr_96px] items-center gap-4 mt-3.5">
      <span className="font-semibold">{label}</span>
      <MemoryBar segments={segments} total={split.total} height={30} />
      <span className="text-right text-mute">可用 {fmtGb(split.free)}</span>
    </div>
  );

  return (
    <>
      <Head
        headline={error ? (changed ? '处理了一部分' : '没有处理成功') : '处理好了'}
        sub={!changed ? '什么都没有改动，电脑和处理前一样。' : switchedOff.length > 0 ? '重启一次电脑，开机部分的效果才会完全出来。' : '改动已经生效。'}
        badge={error ? 'warn' : 'ok'}
      />
      {error && (
        <p role="alert" className="mt-4 px-4 py-3 rounded-lg bg-warnbg text-warn text-[13px]">
          {error}
        </p>
      )}
      {/* With nothing changed there is nothing to compare, so only the reason is shown. */}
      {changed && (<>
      {/* A card only for what this run could have changed. */}
      <div className="flex flex-wrap gap-4 mt-6 [&>section]:flex-1 [&>section]:basis-[200px]">
        <Hero
          label="可用内存"
          to={fmtGb(after.memory.free)}
          from={fmtGb(before.memory.free)}
          note={blockedDone.length === 0 && switchedOff.length > 0 ? '关掉启动项后，重启才释放' : '现在的读数，会随正在用的软件变化'}
        />
        <Hero label="开机启动的程序" to={`${after.startCount} 个`} from={`${before.startCount} 个`} note={switchedOff.length > 0 ? '下次开机生效' : '这一项没有变化'} />
        {backBefore > 0 && (
          <Hero label="建议拦住的后台程序" to={`${backAfter} 个`} from={`${backBefore} 个`} note={blockedDone.length > 0 ? '现在就生效' : '这一项没有变化'} />
        )}
        {cleanedGain > 0.05 && (
          <Hero label="C 盘可用" to={`${report.hardware.cFreeGb.toFixed(1)} GB`} from={`${run.before.hardware.cFreeGb.toFixed(1)} GB`} note="清掉的文件不能找回" />
        )}
      </div>
      <section className={`${panel} px-6 py-5 mt-4`}>
        <h2 className="text-sm font-semibold">内存占用</h2>
        {row('处理前', beforeBar, before.memory)}
        {row('现在', nowBar, after.memory)}
        <Legend segments={nowBar} />
      </section>
      </>)}
      <div className="flex-1 min-h-6" />
      <div className="flex items-center gap-3">
        {run.result?.snapshotId && changed && (
          <button onClick={() => onUndo(run.result!.snapshotId!)} disabled={undoing} className={`${btnGhost} !h-12`}>
            {undoing ? '撤销中…' : '撤销这次处理'}
          </button>
        )}
        {run.result?.snapshotId && changed && (
          <button onClick={() => onOpen('rollback')} className={linkBtn}>
            之后有软件不正常？
          </button>
        )}
        <span className="flex-1" />
        {switchedOff.length > 0 && (
          <button onClick={onRestart} className={`${btnGhost} !h-12`}>
            现在重启
          </button>
        )}
        <button onClick={onDone} className={`${bigBtn} !px-14`}>
          完成
        </button>
      </div>
    </>
  );
};

export const HomePage: React.FC<Props> = (props) => {
  const { report, scanning, run } = props;
  const content = () => {
    if (run) return run.result && report && !scanning ? <Result {...props} report={report} run={run} /> : <Working run={run} />;
    if (scanning) return <Checking />;
    if (!report) return <Idle {...props} />;
    const d = diagnose(report, props.prefs);
    return d.groups.length === 0 && d.cause !== 'disk' && d.cause !== 'memory' && d.cause !== 'space' ? (
      <Clean {...props} report={report} />
    ) : (
      <Verdict {...props} report={report} />
    );
  };
  return <div className="flex-1 flex flex-col pt-6 pb-4">{content()}</div>;
};
