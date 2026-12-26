import React, { useState } from 'react';
import { Check, Copy, Download, Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import type { UpdateState, UserConfig } from '../../electron/engine/types';
import { Head } from '../components/Top';
import { Cols, Row, Section, Switch } from '../components/ui';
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
  if (u.status === 'ready') return `${u.version} 已下载好。${auto ? '退出时自动安装。' : '点按钮才会安装。'}`;
  if (u.status === 'latest') return '已经是最新版本。';
  if (u.status === 'error') return '这次没有检查成功，请确认能打开 GitHub。';
  return auto ? '启动时和之后每 6 小时检查一次。' : '自动更新已关闭，需要时手动检查。';
}

const THEME_ICON: Record<ThemePref, React.ReactNode> = { system: <Monitor />, light: <Sun />, dark: <Moon /> };

export const SettingsPage: React.FC<Props> = ({ config, onChange, theme, onTheme, update, onCheckUpdate, onInstallUpdate, onUnignore }) => {
  if (!config) return null;
  const rows: { key: 'guardEnabled' | 'launchAtLogin' | 'autoCleanWeekly'; title: string; desc: string; disabled?: boolean }[] = [
    { key: 'guardEnabled', title: '后台守护', desc: '留在托盘。占用过高、拦住的又运行、新增开机启动、C 盘快满时通知。' },
    {
      key: 'launchAtLogin',
      title: '开机时自动守护',
      desc: config.guardEnabled ? '开机后直接进托盘。' : '需要先打开后台守护。',
      disabled: !config.guardEnabled
    },
    { key: 'autoCleanWeekly', title: '每周自动清理', desc: '只删超过一天的临时文件、崩溃记录和错误报告。' }
  ];

  const ready = update?.status === 'ready';
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    setCopied(await window.iguard.copyFeedback().catch(() => false));
    setTimeout(() => setCopied(false), 3000);
  };
  return (
    <>
      <Head title="设置" />
      <Cols
        left={[
          <Section key="look" title="外观">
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
          </Section>,
          <Section key="update" title="更新" status>
            {update && (
              <Row
                wrap
                name={ready ? `新版本 ${update.version} 可以安装` : `当前版本 ${update.current}`}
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
              control={<Switch on={config.autoUpdate} label="自动更新" disabled={update?.status === 'unsupported'} onClick={() => onChange({ autoUpdate: !config.autoUpdate })} />}
            />
          </Section>,
          <Section key="feedback" title="反馈问题">
            <Row
              wrap
              name="复制版本号和处理记录"
              sub="不上传，由你自己发出去"
              control={
                <button className="btn" onClick={copy}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? '已复制' : '复制'}
                </button>
              }
            />
            <Row
              name="到 GitHub 反馈"
              sub="用浏览器打开，需要 GitHub 账号"
              control={
                <button className="btn" onClick={() => void window.iguard.openFeedback()}>
                  打开
                </button>
              }
            />
          </Section>
        ]}
        right={[
          <Section key="guard" title="后台和清理">
            {rows.map((r) => (
              <Row
                key={r.key}
                wrap
                name={r.title}
                off={r.disabled}
                sub={r.desc.replace(/。$/, '')}
                control={<Switch on={config[r.key] && !r.disabled} label={r.title} disabled={r.disabled} onClick={() => onChange({ [r.key]: !config[r.key] })} />}
              />
            ))}
          </Section>,
          config.ignored.length > 0 && (
            <Section key="ignored" title="不再建议的程序">
              {config.ignored.map((i) => (
                <Row
                  key={i.key}
                  name={i.name}
                  control={
                    <button className="btn" onClick={() => onUnignore(i.key, i.name)} aria-label={`重新建议 ${i.name}`}>
                      重新建议
                    </button>
                  }
                />
              ))}
            </Section>
          )
        ]}
      />
    </>
  );
};
