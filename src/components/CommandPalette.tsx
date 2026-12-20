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

  const renderIcon = (kind: CommandEntry['icon']) => {
    const cls = 'w-4 h-4';
    switch (kind) {
      case 'clean': return <Sparkles className={`${cls} text-[#38bdf8]`} />;
      case 'scan': return <RefreshCw className={`${cls} text-[#34d399]`} />;
      case 'shield': return <ShieldCheck className={`${cls} text-[#34d399]`} />;
      case 'trash': return <Trash2 className={`${cls} text-[#38bdf8]`} />;
      case 'sliders': return <Sliders className={`${cls} text-[#94a3b8]`} />;
      case 'rollback': return <RotateCcw className={`${cls} text-[#fbbf24]`} />;
      case 'folder': return <FolderOpen className={`${cls} text-[#94a3b8]`} />;
      case 'quit': return <Power className={`${cls} text-[#fb7185]`} />;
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
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/60 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#161a24]/95 shadow-2xl overflow-hidden"
        style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), 0 24px 60px rgba(0,0,0,0.6)' }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/10">
          <Search className="w-4 h-4 text-[#94a3b8] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入指令：日清 / 体检 / 临时 / 护栏 / 回滚 / 退出..."
            className="flex-1 bg-transparent text-sm text-[#edf1f7] placeholder:text-[#64748b] outline-none"
          />
          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[11px] font-mono text-[#94a3b8]">ESC</span>
        </div>

        <div className="max-h-72 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#64748b]">没有匹配的快捷指令</div>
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
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition duration-150 ${
                    active ? 'bg-white/10 text-white' : 'text-[#cbd5e1] hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {renderIcon(cmd.icon)}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{cmd.label}</div>
                      <div className="text-[11px] text-[#94a3b8] truncate">{cmd.hint}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-[#64748b]">{cmd.category}</span>
                    {active && <CornerDownLeft className="w-3.5 h-3.5 text-[#38bdf8]" />}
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
