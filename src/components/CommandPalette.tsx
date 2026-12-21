import React, { useEffect, useRef, useState } from 'react';
import { Search, Sparkles, RefreshCw, ShieldCheck, Trash2, Sliders, RotateCcw, FolderOpen, Power, CornerDownLeft } from 'lucide-react';

export interface CommandEntry {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  category: '快捷动作' | '页面跳转' | '系统';
  icon: 'clean' | 'scan' | 'shield' | 'trash' | 'sliders' | 'rollback' | 'folder' | 'quit';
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

  if (!open) return null;

  const renderIcon = (kind: CommandEntry['icon'], active: boolean) => {
    const cls = `w-[18px] h-[18px] ${active ? 'text-lime' : kind === 'quit' ? 'text-ember' : 'text-dim'}`;
    switch (kind) {
      case 'clean': return <Sparkles className={cls} />;
      case 'scan': return <RefreshCw className={cls} />;
      case 'shield': return <ShieldCheck className={cls} />;
      case 'trash': return <Trash2 className={cls} />;
      case 'sliders': return <Sliders className={cls} />;
      case 'rollback': return <RotateCcw className={cls} />;
      case 'folder': return <FolderOpen className={cls} />;
      case 'quit': return <Power className={cls} />;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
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
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[13vh] px-4 bg-black/75"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="指令面板"
    >
      <div
        className="w-full max-w-xl rounded-3xl border border-paper/25 bg-ink overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-5 h-14 border-b border-rule">
          <Search className="w-[18px] h-[18px] text-dim shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入指令：日清 / 体检 / 临时 / 护栏 / 回滚 / 退出…"
            aria-label="指令搜索"
            className="flex-1 bg-transparent text-base text-paper placeholder:text-dim outline-none"
          />
          <span className="px-2 py-0.5 rounded-full border border-rule text-[11px] font-mono text-dim">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-dim">没有匹配的快捷指令</div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={cmd.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onClose();
                    cmd.run();
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl text-left transition cursor-pointer ${
                    active ? 'bg-raised ring-1 ring-lime/60' : ''
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    {renderIcon(cmd.icon, active)}
                    <div className="min-w-0">
                      <div className={`text-sm font-bold truncate ${active ? 'text-lime' : ''}`}>{cmd.label}</div>
                      <div className="text-[12.5px] text-dim truncate">{cmd.hint}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-dim">{cmd.category}</span>
                    {active && <CornerDownLeft className="w-4 h-4 text-lime" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
