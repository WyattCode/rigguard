import React, { useEffect, useRef, useState } from 'react';
import { Search, Activity, Sparkles, RefreshCw, Trash2, SlidersHorizontal, RotateCcw, FolderOpen, Power, SunMoon, Home, Settings, LogOut } from 'lucide-react';

export interface CommandEntry {
  id: string;
  label: string;
  hint?: string;
  keywords: string;
  category: '快捷操作' | '页面跳转' | '系统';
  icon: 'clean' | 'scan' | 'home' | 'activity' | 'power' | 'trash' | 'sliders' | 'rollback' | 'gear' | 'folder' | 'quit' | 'theme';
  run: () => void;
}

interface Props {
  open: boolean;
  commands: CommandEntry[];
  onClose: () => void;
}

/** A name that contains the words comes before one that is only related to them; 0 means no match. */
function rank(c: CommandEntry, q: string): number {
  if (c.label.toLowerCase().includes(q)) return 4;
  const words = c.keywords.toLowerCase();
  if (words.split(' ').includes(q)) return 3;
  if (words.includes(q)) return 2;
  return (c.hint ?? '').toLowerCase().includes(q) ? 1 : 0;
}

export const CommandPalette: React.FC<Props> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const filtered = q
    ? commands
        .map((c) => ({ c, score: rank(c, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || Number(b.c.category === '页面跳转') - Number(a.c.category === '页面跳转'))
        .map((x) => x.c)
    : commands;

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    setActiveIdx((i) => Math.min(i, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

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
    activity: <Activity />,
    trash: <Trash2 />,
    home: <Home />,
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
          <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索功能或设置" aria-label="搜索功能" />
          <span className="tag">Esc</span>
        </label>
        <div className="cmds">
          {filtered.length === 0 && <p className="none">未找到相关功能</p>}
          {filtered.map((cmd, idx) => (
            <button
              key={cmd.id}
              ref={idx === activeIdx ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                onClose();
                cmd.run();
              }}
              className={`cmd${idx === activeIdx ? ' first' : ''}`}
            >
              {ICONS[cmd.icon]}
              <b>{cmd.label}</b>
              <span className="cut">{cmd.hint}</span>
              <em>{idx === activeIdx ? '按 Enter 打开' : cmd.category}</em>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
