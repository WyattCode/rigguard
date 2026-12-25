import React from 'react';
import { Download, Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import type { UpdateState, UserConfig } from '../../electron/engine/types';
import { Switch } from '../components/ui';
import { THEME_LABEL, THEME_ORDER, type ThemePref } from '../theme';

interface Props {
  config: UserConfig | null;
  onChange: (patch: Partial<UserConfig>) => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  update: UpdateState | null;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onUnignore: (key: string, name: string) => void;
}

function updateText(u: UpdateState, auto: boolean): string {
  if (u.status === 'unsupported') return '这是免安装版，不能自动更新。';
  if (u.status === 'checking') return '正在检查…';
  if (u.status === 'downloading') return `正在下载 ${u.version}，已完成 ${u.percent ?? 0}%`;
  if (u.status === 'ready') return `${u.version} 已下载好。${auto ? '退出时自动安装。' : '点下面按钮才会安装。'}`;
  if (u.status === 'latest') return '已经是最新版本。';
  if (u.status === 'error') return '这次没有检查成功，请确认能打开 GitHub。';
  return auto ? '启动时和之后每 6 小时检查一次。' : '自动更新已关闭，需要时手动检查。';
}

const THEME_ICON: Record<ThemePref, React.ReactNode> = { system: <Monitor />, light: <Sun />, dark: <Moon /> };

/** One setting per line: what it is on the left, the control on the right, always in the same place. */
const Row: React.FC<{ title: string; desc?: React.ReactNode; dim?: boolean; children: React.ReactNode }> = ({ title, desc, dim, children }) => (
  <div className="setrow">
    <div className={dim ? 'opacity-60' : undefined}>
      <h3>{title}</h3>
      {desc && <p className="sm mut">{desc}</p>}
    </div>
    {children}
  </div>
);

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme, update, onCheckUpdate, onInstallUpdate, onUnignore }) => {
  if (!config) return null;
  const rows: { key: 'guardEnabled' | 'launchAtLogin' | 'autoCleanWeekly'; title: string; desc: string; disabled?: boolean }[] = [
    { key: 'guardEnabled', title: '后台守护', desc: '关窗后留在托盘。程序持续占用过高、拦住的程序又运行、C 盘快满时通知。' },
    {
      key: 'launchAtLogin',
      title: '开机时自动守护',
      desc: config.guardEnabled ? '开机后直接进托盘。' : '需要先打开后台守护。',
      disabled: !config.guardEnabled
    },
    { key: 'autoCleanWeekly', title: '每周自动清理', desc: '只删超过一天的临时文件、崩溃记录和错误报告。' }
  ];

  return (
    <div className="stack">
      <section className="tile setrows !gap-0">
        <h2>外观</h2>
        <Row title="主题">
          <div className="seg" role="radiogroup" aria-label="外观">
            {THEME_ORDER.map((p) => (
              <button key={p} role="radio" aria-checked={theme === p} onClick={() => onTheme(p)}>
                {THEME_ICON[p]}
                {THEME_LABEL[p]}
              </button>
            ))}
          </div>
        </Row>
      </section>

      <section className="tile setrows !gap-0">
        <h2>后台和清理</h2>
        {rows.map((r) => (
          <Row key={r.key} title={r.title} desc={r.desc} dim={r.disabled}>
            <Switch on={config[r.key] && !r.disabled} label={r.title} disabled={r.disabled} onClick={() => onChange({ [r.key]: !config[r.key] })} />
          </Row>
        ))}
      </section>

      <section className="tile setrows !gap-0">
        <h2>版本与更新</h2>
        {update && (
          <Row title={`当前版本 ${update.current}`} desc={<span role="status">{updateText(update, config.autoUpdate)}</span>}>
            {update.status === 'ready' ? (
              <button className="btn pri" onClick={onInstallUpdate}>
                <Download />
                重启更新
              </button>
            ) : update.status !== 'unsupported' ? (
              <button className="btn" onClick={onCheckUpdate} disabled={update.status === 'checking' || update.status === 'downloading'}>
                <RefreshCw />
                检查更新
              </button>
            ) : (
              <span />
            )}
          </Row>
        )}
        <Row title="自动更新" desc="从 GitHub 下载，退出时安装。">
          <Switch on={config.autoUpdate} label="自动更新" disabled={update?.status === 'unsupported'} onClick={() => onChange({ autoUpdate: !config.autoUpdate })} />
        </Row>
      </section>

      {config.ignored.length > 0 && (
      <section className="tile setrows !gap-0">
        <h2>不再建议的程序</h2>
        {config.ignored.map((i) => (
          <div key={i.key} className="setrow">
            <span className="truncate">{i.name}</span>
            <button className="btn" onClick={() => onUnignore(i.key, i.name)} aria-label={`重新建议 ${i.name}`}>
              重新建议
            </button>
          </div>
        ))}
      </section>
      )}
    </div>
  );
};
