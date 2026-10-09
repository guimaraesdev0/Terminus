import React from 'react';

export const Titlebar: React.FC = () => {
  const handleMinimize = () => (window as any).ipcRenderer.send('window-minimize');
  const handleMaximize = () => (window as any).ipcRenderer.send('window-maximize');
  const handleClose = () => (window as any).ipcRenderer.send('window-close');

  return (
    <div className="h-[30px] shrink-0 border-b border-line flex items-center px-3 gap-3 bg-panel drag">
      <div className="flex gap-1 no-drag">
        <button
          onClick={handleClose}
          title="Close"
          className="w-[26px] h-[22px] flex items-center justify-center text-fg-mid hover:bg-err hover:text-black text-[12px] leading-none cursor-pointer transition-colors"
        >
          ×
        </button>
        <button
          onClick={handleMinimize}
          title="Minimize"
          className="w-[26px] h-[22px] flex items-center justify-center text-fg-mid hover:bg-line-2 hover:text-fg text-[12px] leading-none cursor-pointer transition-colors"
        >
          ─
        </button>
        <button
          onClick={handleMaximize}
          title="Maximize"
          className="w-[26px] h-[22px] flex items-center justify-center text-fg-mid hover:bg-line-2 hover:text-fg text-[12px] leading-none cursor-pointer transition-colors"
        >
          □
        </button>
      </div>
      <div className="flex-1 text-center text-fg-mid text-[11px] tracking-[0.18em] uppercase">
        terminus{__TERMINUS_BUILD__.channel === 'canary' ? ' canary' : ''} — runtime
      </div>
      <div className="text-fg-dim text-[11px] tracking-[0.05em]">
        v{(window as any).appVersion || '0.1.0'} · {(window as any).sysInfo?.platform || 'darwin'} · {(window as any).sysInfo?.arch || 'arm64'}
      </div>
    </div>
  );
};
