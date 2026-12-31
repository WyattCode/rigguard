import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ActionItem, LiveSample, ProcessRow } from '../../electron/engine/types';
import { liveVerdict } from '../lib/liveVerdict';
import { killToAction } from '../lib/actions';
import { processIdentity } from '../../electron/engine/processIdentity';
import { QueueButton, Row, Section, fmtMb, memBar } from './ui';

interface Props {
  processes: ProcessRow[];
  /** The most memory any program on the page holds: every memory bar is drawn against it. */
  biggest: number;
  focusList: string[];
  selectedActions: Map<string, ActionItem>;
  onToggleAction: (action: ActionItem) => void;
  onToggleFocus: (name: string) => void;
  live: LiveSample | null;
  onLive: (sample: LiveSample) => void;
}

type By = 'memMb' | 'cpuPct' | 'ioMbps';

const METRIC: Record<By, string> = { memMb: '内存', cpuPct: '处理器', ioMbps: '磁盘' };
const show = (p: ProcessRow, by: By) => (by === 'memMb' ? fmtMb(p.memMb) : by === 'cpuPct' ? `${p.cpuPct}%` : `${p.ioMbps.toFixed(1)} MB/s`);

/** What not starting by itself means belongs on the startup page, not next to a button that ends the program. */
const aboutRunning = (about: string) => about.replace(/关闭自启后[^。]*。/g, '');

/** "What is using my computer": the busiest programs right now, by memory, CPU or file traffic. */
export const ProcessRanking: React.FC<Props> = ({ processes, biggest, focusList, selectedActions, onToggleAction, onToggleFocus, live, onLive }) => {
  const [by, setBy] = useState<By>('memMb');
  const [all, setAll] = useState(false);
  // The check's figures go stale; "it is slow right now" needs ones taken now.
  const [looking, setLooking] = useState(false);
  const [failed, setFailed] = useState(false);
  // A newer check invalidates any look that is still in flight, so a late sample cannot repopulate
  // the ranking after the report has moved on.
  const lookGen = useRef(0);
  useEffect(() => { lookGen.current += 1; }, [processes]);
  const lookNow = async () => {
    setLooking(true);
    setFailed(false);
    const gen = ++lookGen.current;
    try {
      const s = await window.iguard.sampleNow();
      if (gen !== lookGen.current) return;
      onLive(s);
      const cause = liveVerdict(s).by;
      if (cause) setBy(cause);
    } catch {
      if (gen === lookGen.current) setFailed(true);
    } finally {
      setLooking(false);
    }
  };
  const when = live ? '当前' : '体检时';
  const at = live && new Date(live.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  // A program using none of it has no place in the ranking.
  const sorted = (live?.processes ?? processes).filter((p) => p[by] >= (by === 'memMb' ? 1 : 0.1)).sort((a, b) => b[by] - a[by] || b.memMb - a.memMb);
  const rows = sorted.slice(0, all ? 30 : 8);
  const max = by === 'memMb' ? biggest : Math.max(0.1, sorted[0]?.[by] ?? 0);

  return (
    <Section
      title="占用排行"
      note={at ? `更新于 ${at}` : '体检时的数据'}
      wide={by === 'ioMbps'}
      right={
        <>
          <button className="btn" onClick={lookNow} disabled={looking}>
            <RefreshCw className={looking ? 'spin' : undefined} />
            {looking ? '正在刷新' : '刷新'}
          </button>
          <div className="seg" role="group" aria-label="排序方式">
            {(Object.keys(METRIC) as By[]).map((k) => (
              <button key={k} onClick={() => setBy(k)} aria-pressed={by === k}>
                {METRIC[k]}
              </button>
            ))}
          </div>
        </>
      }
      after={
        sorted.length > 8 && (
          <div className="foot">
            <button className="btn" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? '仅显示前 8 个' : `查看前 ${Math.min(30, sorted.length)} 个`}
            </button>
          </div>
        )
      }
    >
      {(failed || live) && <Row wrap name={failed || !live ? '读取失败，请重试' : liveVerdict(live).text} />}
      {sorted.length === 0 && <Row name={`${when}没有程序占用${METRIC[by]}`} />}
      {rows.map((p) => {
        const action = killToAction(p);
        const path = p.path || p.iconPath;
        const queued = selectedActions.has(action.id);
        const inFocus = focusList.includes(p.name);
        const about = p.about && aboutRunning(p.about);
        const others = (Object.keys(METRIC) as By[]).filter((m) => m !== by && p[m] > 0).map((m) => `${METRIC[m]} ${show(p, m)}`);
        const fixed = p.isProtected || p.isSystem;
        return (
          <Row
            key={processIdentity(p.name, path)}
            name={p.label}
            sub={queued ? '将结束，待应用' : [`${p.count} 个进程`, inFocus && '专注时暂停'].filter(Boolean).join('，')}
            warn={queued}
            queued={queued}
            bar={by === 'memMb' ? memBar(p.memMb, max) : p[by] / max}
            value={show(p, by)}
            control={
              fixed ? (
                <span className="lk">{p.isProtected ? '受保护' : '系统进程'}</span>
              ) : (
                <QueueButton queued={queued} idle="结束" undo="取消" label={`${queued ? '取消结束' : '结束'} ${p.label}`} onClick={() => onToggleAction(action)} />
              )
            }
          >
            {about && <p>{about}</p>}
            <p className="mut">
              进程名 {p.name}{path ? ` · ${path}` : ''}
              {others.length > 0 && `，${others.join('，')}`}
            </p>
            {fixed ? (
              <p className="mut">{p.isProtected ? '受保护，iSweep 不会结束或暂停该进程。' : '系统进程，无法结束。'}</p>
            ) : (
              <QueueButton queued={inFocus} idle="专注时暂停" undo="取消专注时暂停" label={`${inFocus ? '取消专注时暂停' : '专注时暂停'} ${p.label}`} onClick={() => onToggleFocus(p.name)} />
            )}
          </Row>
        );
      })}
    </Section>
  );
};
