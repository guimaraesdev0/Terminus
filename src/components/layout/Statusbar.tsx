import React, { useState, useEffect } from 'react';
import { Project } from '../../utils/projectService';
import { formatTokenCount } from '../../domain/usage';

interface MemoryUsage {
  app: number;
  total: number;
  free?: number;
  used?: number;
}

interface StatusbarProps {
  activeProject?: Project | null;
  onCloseProject?: () => void;
  totalTokens?: number;
  onOpenUsage?: () => void;
}

export const Statusbar: React.FC<StatusbarProps> = ({ 
  activeProject, 
  onCloseProject,
  totalTokens = 0,
  onOpenUsage 
}) => {
  const [mem, setMem] = useState<MemoryUsage>({ app: 0, total: 0 });
  const [time, setTime] = useState('UTC 00:00:00');
  
  useEffect(() => {
    const updateStats = async () => {
      const info = (window as any).systemInfo;
      if (info?.getMemoryUsage) {
        try {
          const usage = await info.getMemoryUsage();
          setMem(usage);
        } catch (e) {
          console.error(e);
        }
      }
      
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      
      const offset = -now.getTimezoneOffset() / 60;
      const offsetStr = offset >= 0 ? `+${offset}` : `${offset}`;
      
      setTime(`UTC${offsetStr} ${hh}:${mm}:${ss}`);
    };
    
    updateStats();
    const interval = setInterval(updateStats, 1000);
    return () => clearInterval(interval);
  }, []);

  const formatMem = (bytes: number) => {
    if (bytes === 0) return '0M';
    if (bytes > 1024 * 1024 * 1024) {
      return (bytes / (1024 * 1024 * 1024)).toFixed(1) + 'G';
    }
    return Math.round(bytes / (1024 * 1024)) + 'M';
  };

  const systemUsedMem = mem.used ?? (mem.total && mem.free !== undefined ? mem.total - mem.free : 0);

  return (
    <div className="h-[24px] shrink-0 border-t border-line flex items-center px-3 gap-[18px] text-fg-dim text-[10.5px] tracking-[0.1em] uppercase bg-panel mt-auto">
      {activeProject ? (
        <span className="flex items-center gap-1 select-none">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--theme-accent)] mr-1.5" />
          ACTIVE PROJECT: <b className="text-fg font-mono normal-case tracking-normal">{activeProject.nm}</b>
          <button 
            onClick={(e) => {
              e.stopPropagation();
              onCloseProject && onCloseProject();
            }}
            title="Close project"
            className="text-[9.5px] text-accent hover:text-err ml-1.5 cursor-pointer bg-transparent border-none p-0 flex items-center justify-center font-mono leading-none tracking-normal normal-case hover:underline"
          >
            [CLOSE]
          </button>
        </span>
      ) : (
        <span className="flex items-center">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--theme-accent-dim)] mr-1.5" />
          RUNTIME <b className="text-fg-mid font-normal ml-1">READY</b>
        </span>
      )}
      <span>
        UPLINK <b className="text-fg-mid font-normal ml-1">LOCAL</b>
      </span>
      <span>
        MEM SYS <b className="text-fg-mid font-normal ml-1">{formatMem(systemUsedMem)} / {formatMem(mem.total)}</b>
      </span>
      <span>
        APP <b className="text-fg-mid font-normal ml-1">{formatMem(mem.app)}</b>
      </span>
      {activeProject && (
        <span
          onClick={onOpenUsage}
          className={`flex items-center select-none transition-colors ${onOpenUsage ? 'cursor-pointer hover:text-fg' : ''}`}
          title="Total project tokens (click to view Usage)"
        >
          TOKENS <b className="text-accent font-mono ml-1 font-normal">{formatTokenCount(totalTokens)}</b>
        </span>
      )}
      
      <div className="flex-1" />
      
      <span className="text-accent">TERMINUS · {(window as any).appVersion || '0.1.0'}</span>
      <span>{time}</span>
    </div>
  );
};
