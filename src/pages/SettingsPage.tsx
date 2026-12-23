import React from 'react';
import type { UserConfig } from '../../electron/engine/types';
import { PAGE_LABEL } from '../lib/labels';
import { PageHead, Switch, panel } from '../components/ui';
import { THEME_LABEL, THEME_ORDER, type ThemePref } from '../theme';

interface Props {
  config: UserConfig | null;
  onChange: (patch: Partial<UserConfig>) => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
}

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme }) => {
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
      <PageHead compact title={PAGE_LABEL.settings} desc="下面三个开关默认都是关的。不打开后台守护时，关掉窗口 iGuard 就完全退出。" />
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
    </div>
  );
};
