import React, { useEffect, useRef, useState } from 'react';
import { Search, Sparkles, RefreshCw, ShieldCheck, Trash2, SlidersHorizontal, RotateCcw, FolderOpen, Power, CornerDownLeft, SunMoon, Home, LayoutGrid, Settings, LogOut } from 'lucide-react';
import { Empty } from './ui';

export interface CommandEntry {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  category: '快捷操作' | '页面跳转' | '系统';
  icon: 'clean' | 'scan' | 'home' | 'grid' | 'shield' | 'power' | 'trash' | 'sliders' | 'rollback' | 'gear' | 'folder' | 'quit' | 'theme';
  run: () => void;
}

interface Props {
  open: boolean;
  commands: CommandEntry[];
  onClose: () => void;
}

export const CommandPalette: React.FC<Props> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = commands.filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.label.toLowerCase().includes(q) ||
      c.hint.toLowerCase().includes(q) ||
      c.keywords.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const ICONS: Record<CommandEntry['icon'], React.ReactNode> = {
    clean: <Sparkles />,
    scan: <RefreshCw />,
    shield: <ShieldCheck />,
    trash: <Trash2 />,
    home: <Home />,
    grid: <LayoutGrid />,
    power: <Power />,
    gear: <Settings />,
    sliders: <SlidersHorizontal />,
    rollback: <RotateCcw />,
    folder: <FolderOpen />,
    quit: <LogOut />,
    theme: <SunMoon />
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      const target = filtered[activeIdx];
      onClose();
      target.run();
    }
  };

  return (
    <div className="scrim pal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label="搜索功能" onKeyDown={handleKeyDown}>
        <label className="field">
          <Search />
          <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="想做什么？例如：清理 / 体检 / 撤销 / 深色 / 退出" aria-label="搜索功能" />
          <span className="tag">Esc</span>
        </label>
        <div className="body">
          {filtered.length === 0 ? (
            <Empty icon={<Search />} title="没找到相关功能">
              <p>换个说法试试。</p>
            </Empty>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                ref={idx === activeIdx ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onClose();
                  cmd.run();
                }}
                className={`cmd${idx === activeIdx ? " first" : ""}`}
              >
                <span className={idx === activeIdx ? "acct" : "mut"}>{ICONS[cmd.icon]}</span>
                <span className="grow">
                  <b className="block truncate">{cmd.label}</b>
                  <span className="block sm mut truncate">{cmd.hint}</span>
                </span>
                <span className="sm mut">{cmd.category}</span>
                {idx === activeIdx && <CornerDownLeft className="acct" />}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
