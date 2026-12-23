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

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme, update, onCheckUpdate, onInstallUpdate, onUnignore }) => {
  if (!config) return null;
  const rows: { key: 'guardEnabled' | 'launchAtLogin' | 'autoCleanWeekly'; title: string; desc: string; disabled?: boolean }[] = [
    { key: 'guardEnabled', title: '后台守护', desc: '关掉窗口后留在右下角托盘，每 5 分钟轻量检查一次：程序持续占用过高，或拦住的程序又在运行时通知你。' },
    {
      key: 'launchAtLogin',
      title: '开机时自动守护',
      desc: config.guardEnabled ? '登录 Windows 后直接进托盘，不弹窗口。' : '需要先打开后台守护。',
      disabled: !config.guardEnabled
    },
    { key: 'autoCleanWeekly', title: '每周自动清理', desc: '只清能放心删的临时文件和崩溃记录。到期时如果 iGuard 没在运行，下次打开时补做。' }
  ];

  return (
    <div className="tg halves">
      <div className="col">
        <section className="tile">
          <div>
            <h2>外观</h2>
            <p className="sm mut">默认跟随 Windows 的明暗设置。</p>
          </div>
          <div className="themes" role="radiogroup" aria-label="外观">
            {THEME_ORDER.map((p) => (
              <button key={p} role="radio" aria-checked={theme === p} onClick={() => onTheme(p)}>
                {THEME_ICON[p]}
                {THEME_LABEL[p]}
              </button>
            ))}
          </div>
        </section>
        <section className="tile">
          <div>
            <h2>平时帮你留意</h2>
            <p className="sm mut">不打开后台守护时，关掉窗口 iGuard 就完全退出。</p>
          </div>
          <ul className="list">
            {rows.map((r) => {
              const on = config[r.key] && !r.disabled;
              return (
                <li key={r.key}>
                  <div className={`grow${r.disabled ? ' opacity-60' : ''}`}>
                    <h3>{r.title}</h3>
                    <p className="sm mut">{r.desc}</p>
                  </div>
                  <Switch on={on} label={r.title} disabled={r.disabled} onClick={() => onChange({ [r.key]: !config[r.key] })} />
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <div className="col">
        <section className={`tile${update?.status === 'ready' ? ' lead' : ''}`}>
          <div className="row between">
            <h2>版本与更新</h2>
            {update && <span className="num mut">当前 {update.current}</span>}
          </div>
          {update && <p role="status">{updateText(update, config.autoUpdate)}</p>}
          {update &&
            (update.status === 'ready' ? (
              <button className="btn pri big" onClick={onInstallUpdate}>
                <Download />
                重启更新
              </button>
            ) : (
              update.status !== 'unsupported' && (
                <button className="btn self-start" onClick={onCheckUpdate} disabled={update.status === 'checking' || update.status === 'downloading'}>
                  <RefreshCw />
                  检查更新
                </button>
              )
            ))}
          <ul className="list">
            <li>
              <div className="grow">
                <h3>自动更新</h3>
                <p className="sm mut">新版本在后台下载，退出时装好。检查时会连接 GitHub，不上传你的文件和体检结果。</p>
              </div>
              <Switch on={config.autoUpdate} label="自动更新" onClick={() => onChange({ autoUpdate: !config.autoUpdate })} />
            </li>
          </ul>
        </section>
        <section className="tile">
          <div>
            <h2>不再建议的程序</h2>
            <p className="sm mut">{config.ignored.length ? '首页体检不会再提这些程序。' : '还没有。在体检结果里点“别再建议”的程序会出现在这里。'}</p>
          </div>
          {config.ignored.length > 0 && (
            <ul className="list">
              {config.ignored.map((i) => (
                <li key={i.key}>
                  <span className="grow truncate">{i.name}</span>
                  <button className="btn" onClick={() => onUnignore(i.key, i.name)} aria-label={`重新建议 ${i.name}`}>
                    重新建议
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
