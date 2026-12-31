import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import type { UpdateState, UserConfig } from '../../electron/engine/types';
import { Head } from '../components/Head';
import { Row, Section, Switch } from '../components/ui';
import { THEME_LABEL, THEME_ORDER, type ThemePref } from '../theme';

interface Props {
  config: UserConfig | null;
  onChange: (patch: Partial<UserConfig> | ((current: UserConfig) => Partial<UserConfig>)) => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  update: UpdateState | null;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onUnignore: (key: string, name: string) => void;
}

function updateText(u: UpdateState, auto: boolean): string {
  if (u.status === 'unsupported') return '免安装版不支持自动更新。';
  if (u.status === 'checking') return '正在检查…';
  if (u.status === 'downloading') return `正在下载 ${u.version}，已完成 ${u.percent ?? 0}%`;
  if (u.status === 'ready') return `${u.version} 已下载完成。${auto ? '退出时自动安装。' : '点击按钮后安装。'}`;
  if (u.status === 'latest') return '已是最新版本。';
  if (u.status === 'error') return '检查更新失败，请确认可以访问 GitHub。';
  return auto ? '启动时检查，之后每 6 小时检查一次。' : '自动更新已关闭，可手动检查。';
}

const THEME_ICON: Record<ThemePref, React.ReactNode> = { system: <Monitor />, light: <Sun />, dark: <Moon /> };

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme, update, onCheckUpdate, onInstallUpdate, onUnignore }) => {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  useEffect(() => () => window.clearTimeout(copiedTimer.current ?? undefined), []);
  if (!config) return null;
  const rows: { key: 'guardEnabled' | 'launchAtLogin' | 'autoCleanWeekly'; title: string; desc: string; disabled?: boolean }[] = [
    { key: 'guardEnabled', title: '后台守护', desc: '在托盘运行。占用过高、已禁用的程序再次运行、新增开机启动、系统盘空间不足时发送通知。' },
    {
      key: 'launchAtLogin',
      title: '开机时启动后台守护',
      desc: config.guardEnabled ? '开机后在托盘运行，不显示窗口。' : '需要先开启后台守护。',
      disabled: !config.guardEnabled
    },
    { key: 'autoCleanWeekly', title: '每周自动清理', desc: '仅删除崩溃记录、错误报告和 24 小时前的临时文件。' }
  ];

  const ready = update?.status === 'ready';
  const copy = async () => {
    setCopied(await window.iguard.copyFeedback().catch(() => false));
    window.clearTimeout(copiedTimer.current ?? undefined);
    copiedTimer.current = window.setTimeout(() => {
      copiedTimer.current = null;
      setCopied(false);
    }, 3000);
  };
  return (
    <>
      <Head title="设置" />
          <Section title="外观">
            <Row
              name="主题"
              control={
                <div className="seg" role="radiogroup" aria-label="外观">
                  {THEME_ORDER.map((p) => (
                    <button key={p} role="radio" aria-checked={theme === p} onClick={() => onTheme(p)}>
                      {THEME_ICON[p]}
                      {THEME_LABEL[p]}
                    </button>
                  ))}
                </div>
              }
            />
          </Section>
          <Section title="更新" status>
            {update && (
              <Row
                wrap
                name={ready ? `新版本 ${update.version} 可安装` : `当前版本 ${update.current}`}
                sub={updateText(update, config.autoUpdate).replace(/。$/, '')}
                control={
                  ready ? (
                    <button className="btn pri" onClick={onInstallUpdate}>
                      <Download />
                      重启更新
                    </button>
                  ) : (
                    update.status !== 'unsupported' && (
                      <button className="btn" onClick={onCheckUpdate} disabled={update.status === 'checking' || update.status === 'downloading'}>
                        <RefreshCw />
                        检查更新
                      </button>
                    )
                  )
                }
              />
            )}
            <Row
              name="自动更新"
              sub="从 GitHub 下载，退出时安装"
              control={<Switch on={config.autoUpdate} label="自动更新" disabled={update?.status === 'unsupported'} onClick={() => onChange((current) => ({ autoUpdate: !current.autoUpdate }))} />}
            />
          </Section>
          <Section title="后台和清理">
            {rows.map((r) => (
              <Row
                key={r.key}
                wrap
                name={r.title}
                off={r.disabled}
                sub={r.desc.replace(/。$/, '')}
                control={<Switch on={config[r.key] && !r.disabled} label={r.title} disabled={r.disabled} onClick={() => onChange((current) => ({ [r.key]: !current[r.key] }))} />}
              />
            ))}
          </Section>
          {config.ignored.length > 0 && (
            <Section title="不再建议的程序">
              {config.ignored.map((i) => (
                <Row
                  key={i.key}
                  name={i.name}
                  control={
                    <button className="btn" onClick={() => onUnignore(i.key, i.name)} aria-label={`恢复对 ${i.name} 的建议`}>
                      恢复建议
                    </button>
                  }
                />
              ))}
            </Section>
          )}
          <Section title="反馈问题">
            <Row
              wrap
              name="复制版本号和处理记录"
              sub="不会自动上传"
              control={
                <button className="btn" onClick={copy}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? '已复制' : '复制'}
                </button>
              }
            />
            <Row
              name="在 GitHub 上反馈"
              sub="在浏览器中打开，需要 GitHub 账号"
              control={
                <button className="btn" onClick={() => void window.iguard.openFeedback().catch(() => {})}>
                  打开
                </button>
              }
            />
          </Section>
    </>
  );
};
