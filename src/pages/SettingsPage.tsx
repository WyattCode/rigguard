import React from 'react';
import type { UpdateState, UserConfig } from '../../electron/engine/types';
import { PAGE_LABEL } from '../lib/labels';
import { PageHead, Switch, btnSmall, panel } from '../components/ui';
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
  if (u.status === 'ready') return `${u.version} 已下载好。${auto ? '退出时自动安装。' : '点右边按钮才会安装。'}`;
  if (u.status === 'latest') return '已经是最新版本。';
  if (u.status === 'error') return '这次没有检查成功，请确认能打开 GitHub。';
  return auto ? '启动时和之后每 6 小时检查一次。' : '自动更新已关闭，需要时手动检查。';
}

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme, update, onCheckUpdate, onInstallUpdate, onUnignore }) => {
  if (!config) return null;
  const rows: { key: 'guardEnabled' | 'launchAtLogin' | 'autoCleanWeekly'; title: string; desc: string; disabled?: boolean }[] = [
    {
      key: 'guardEnabled',
      title: '后台守护',
      desc: '关掉窗口后留在右下角托盘，每 5 分钟轻量检查一次：程序持续占用过高，或拦住的程序又在运行时通知你。'
    },
    {
      key: 'launchAtLogin',
      title: '开机时自动守护',
      desc: config.guardEnabled ? '登录 Windows 后直接进托盘，不弹窗口。' : '需要先打开后台守护。',
      disabled: !config.guardEnabled
    },
    {
      key: 'autoCleanWeekly',
      title: '每周自动清理',
      desc: '只清能放心删的临时文件和崩溃记录。到期时如果 iGuard 没在运行，下次打开时补做。'
    }
  ];
  return (
    <div className="space-y-6 pt-4 pb-2">
      <PageHead compact title={PAGE_LABEL.settings} desc="不打开后台守护时，关掉窗口 iGuard 就完全退出。" />
      <section className={`${panel} overflow-hidden`} aria-label="版本和更新">
        <div className="px-[18px] py-4 flex items-center justify-between gap-6">
          <div>
            <div className="font-semibold">自动更新</div>
            <div className="mt-0.5 text-[13px] text-mute max-w-[64ch]">新版本在后台下载，退出时装好。检查时会连接 GitHub，不上传你的文件和体检结果。</div>
          </div>
          <Switch on={config.autoUpdate} label="自动更新" text={config.autoUpdate ? '已开启' : '已关闭'} onClick={() => onChange({ autoUpdate: !config.autoUpdate })} />
        </div>
        {update && (
          <div className="px-[18px] py-3 border-t border-line flex items-center justify-between gap-6">
            <div className="text-[13px] text-mute" role="status">
              当前版本 {update.current}。{updateText(update, config.autoUpdate)}
            </div>
            {update.status === 'ready' ? (
              <button onClick={onInstallUpdate} className={btnSmall}>
                重启更新
              </button>
            ) : (
              update.status !== 'unsupported' && (
                <button onClick={onCheckUpdate} disabled={update.status === 'checking' || update.status === 'downloading'} className={btnSmall}>
                  检查更新
                </button>
              )
            )}
          </div>
        )}
      </section>
      <section className={`${panel} px-[18px] py-4 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <div className="font-semibold">外观</div>
          <div className="mt-0.5 text-[13px] text-mute">默认跟随 Windows 的明暗设置。</div>
        </div>
        <div role="radiogroup" aria-label="外观" className="inline-flex p-0.5 rounded-md border border-line2 bg-bg">
          {THEME_ORDER.map((p) => (
            <button
              key={p}
              role="radio"
              aria-checked={theme === p}
              onClick={() => onTheme(p)}
              className={`h-8 px-4 rounded-[5px] text-[13px] cursor-pointer ${theme === p ? 'bg-accent text-onaccent font-semibold' : 'hover:bg-sel'}`}
            >
              {THEME_LABEL[p]}
            </button>
          ))}
        </div>
      </section>
      <section className={`${panel} overflow-hidden`}>
        {rows.map((r, idx) => {
          const on = config[r.key] && !r.disabled;
          return (
            <div key={r.key} className={`px-[18px] py-4 flex items-center justify-between gap-6 ${idx > 0 ? 'border-t border-line' : ''}`}>
              <div className={r.disabled ? 'opacity-50' : ''}>
                <div className="font-semibold">{r.title}</div>
                <div className="mt-0.5 text-[13px] text-mute max-w-[64ch]">{r.desc}</div>
              </div>
              <Switch on={on} label={r.title} text={on ? '已开启' : '已关闭'} onClick={() => !r.disabled && onChange({ [r.key]: !config[r.key] })} />
            </div>
          );
        })}
      </section>
      {config.ignored.length > 0 && (
        <section className={`${panel} overflow-hidden`} aria-label="不再建议的程序">
          <div className="px-[18px] py-4">
            <div className="font-semibold">不再建议的程序</div>
            <div className="mt-0.5 text-[13px] text-mute">首页体检不会再提这些程序。</div>
          </div>
          {config.ignored.map((i) => (
            <div key={i.key} className="px-[18px] py-2.5 border-t border-line flex items-center justify-between gap-4">
              <span className="truncate">{i.name}</span>
              <button onClick={() => onUnignore(i.key, i.name)} className={btnSmall}>
                重新建议
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
