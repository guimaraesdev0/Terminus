import React, { useState, useRef, useEffect } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type {
  AgentProvider,
  AgentRuntimeRole,
  RuntimePanel
} from '../../domain/runtime';
import { appendConsole, registerBrowserPanel } from '../../utils/browserRegistry';
import { AndroidScreen } from './AndroidScreen';

export type AgentPanel = RuntimePanel;
export type { AgentProvider, AgentRuntimeRole };

interface TerminalPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  panel: AgentPanel;
  isSelected?: boolean;
  onClose: (id: string) => void;
  onToggleSize?: (panelId: string) => void;
  onUpdateSpans?: (panelId: string, colSpan: number, rowSpan: number) => void;
  onManualResize?: (panelId: string, colSpan: number, rowSpan: number, commit?: boolean) => void;
  onSelectPanel?: (panelId: string) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onBrowserNavigate?: (panelId: string, url: string) => void;
}

export const TerminalPanel = React.forwardRef<HTMLDivElement, TerminalPanelProps>(({
  panel,
  isSelected = false,
  onClose,
  onToggleSize,
  onUpdateSpans,
  onManualResize,
  onSelectPanel,
  onContextMenu,
  onBrowserNavigate,
  className = '',
  style,
  ...rest
}, ref) => {
  const webviewRef = useRef<any>(null);
  const handleNavigateRef = useRef<any>(null);
  const [urlInput, setUrlInput] = useState(panel.metadata.initial_target || 'https://www.google.com');
  const [isPointerResizing, setIsPointerResizing] = useState(false);

  const terminalContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const baseFontSizeRef = useRef<number>(12);
  const panelRootRef = useRef<HTMLDivElement | null>(null);
  const isSelectedRef = useRef(isSelected);

  useEffect(() => {
    isSelectedRef.current = isSelected;
  }, [isSelected]);

  useEffect(() => {
    if (panel.type !== 'shell' || !terminalContainerRef.current) return;

    if (!termRef.current) {
      const readThemeColor = (name: string, fallback: string) => (
        getComputedStyle(document.documentElement).getPropertyValue(`--theme-${name}`).trim() || fallback
      );

      const initialTerminalTheme = {
        background: readThemeColor('panel', '#020202'),
        foreground: readThemeColor('fg', '#e6e6e6'),
        cursor: readThemeColor('accent', '#a78bfa'),
        cursorAccent: readThemeColor('bg', '#000000'),
        selectionBackground: readThemeColor('accent-ghost', 'rgba(167, 139, 250, 0.3)'),
        black: readThemeColor('bg', '#000000'),
        red: readThemeColor('err', '#fda4af'),
        green: readThemeColor('ok', '#6ee7b7'),
        yellow: readThemeColor('warn', '#fcd34d'),
        blue: readThemeColor('accent', '#93c5fd'),
        magenta: readThemeColor('accent', '#c084fc'),
        cyan: readThemeColor('ok', '#67e8f9'),
        white: readThemeColor('fg', '#ffffff'),
        brightBlack: readThemeColor('fg-dim', '#555555'),
        brightRed: readThemeColor('err', '#fecdd3'),
        brightGreen: readThemeColor('ok', '#a7f3d0'),
        brightYellow: readThemeColor('warn', '#fde68a'),
        brightBlue: readThemeColor('accent', '#bfdbfe'),
        brightMagenta: readThemeColor('accent', '#e879f9'),
        brightCyan: readThemeColor('ok', '#a5f3fc'),
        brightWhite: readThemeColor('fg', '#ffffff')
      };

      const applyTerminalTheme = (theme: any) => {
        if (!theme?.colors || !termRef.current) return;

        termRef.current.options.theme = {
          background: theme.colors.panel || '#020202',
          foreground: theme.colors.fg || '#e6e6e6',
          cursor: theme.colors.accent || '#a78bfa',
          cursorAccent: theme.colors.bg || '#000000',
          selectionBackground: theme.colors['accent-ghost'] || 'rgba(167, 139, 250, 0.3)',
          black: theme.colors.bg || '#000000',
          red: theme.colors.err || '#fda4af',
          green: theme.colors.ok || '#6ee7b7',
          yellow: theme.colors.warn || '#fcd34d',
          blue: theme.colors.accent || '#93c5fd',
          magenta: theme.colors.accent || '#c084fc',
          cyan: theme.colors.ok || '#67e8f9',
          white: theme.colors.fg || '#ffffff',
          brightBlack: theme.colors['fg-dim'] || '#555555',
          brightRed: theme.colors.err || '#fecdd3',
          brightGreen: theme.colors.ok || '#a7f3d0',
          brightYellow: theme.colors.warn || '#fde68a',
          brightBlue: theme.colors.accent || '#bfdbfe',
          brightMagenta: theme.colors.accent || '#e879f9',
          brightCyan: theme.colors.ok || '#a5f3fc',
          brightWhite: theme.colors.fg || '#ffffff'
        };
      };

      const term = new Terminal({
        theme: initialTerminalTheme,
        fontFamily: '"JetBrains Mono", "MesloLGS NF", "Fira Code", ui-monospace, SFMono-Regular, monospace',
        fontSize: 12,
        cursorBlink: true
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(terminalContainerRef.current);

      const syncShellDimensions = () => {
        window.ipcRenderer.send('resize-shell-session', {
          id: panel.id,
          cols: term.cols,
          rows: term.rows
        });
      };

      const onResizeDisposable = term.onResize(syncShellDimensions);

      setTimeout(() => {
        try {
          fitAddon.fit();
          syncShellDimensions();
        } catch (e) {}
      }, 50);

      termRef.current = term;
      const onDataDisposable = term.onData((data: string) => {
        if (!isSelectedRef.current) return;
        window.ipcRenderer.invoke('write-to-shell', {
          id: panel.id,
          command: data
        });
      });

      const handleShellData = (_event: any, data: { id: string; text: string }) => {
        if (data.id === panel.id) {
          term.write(data.text);
        }
      };

      const handleShellReset = (_event: any, data: { id: string }) => {
        if (data.id === panel.id) {
          term.reset();
          setTimeout(syncShellDimensions, 0);
        }
      };

      window.ipcRenderer.on('shell-data', handleShellData);
      window.ipcRenderer.on('shell-reset', handleShellReset);
      window.ipcRenderer.invoke('get-shell-buffer', panel.id).then((res) => {
        if (res?.success && typeof res.text === 'string' && termRef.current === term) {
          term.reset();
          if (res.text) {
            term.write(res.text);
          }
          setTimeout(() => {
            try {
              fitAddon.fit();
              syncShellDimensions();
            } catch (e) {}
          }, 0);
        }
      });

      window.ipcRenderer.invoke('get-theme').then((theme) => {
        applyTerminalTheme(theme);
        if (theme && theme.terminal) {
          term.options.fontFamily = theme.terminal.fontFamily || term.options.fontFamily;
          baseFontSizeRef.current = theme.terminal.fontSize || 12;

          if (terminalContainerRef.current) {
            const w = terminalContainerRef.current.clientWidth;
            const targetFontSize = Math.min(baseFontSizeRef.current, Math.max(5, Math.floor(w / 45)));
            term.options.fontSize = targetFontSize;
          }
          setTimeout(() => { try { fitAddon.fit(); } catch (e) {} }, 10);
        }
      });

      const handleThemeUpdated = (_event: any, theme: any) => {
        applyTerminalTheme(theme);
        if (theme && theme.terminal) {
          term.options.fontFamily = theme.terminal.fontFamily || term.options.fontFamily;
          baseFontSizeRef.current = theme.terminal.fontSize || 12;

          if (terminalContainerRef.current) {
            const w = terminalContainerRef.current.clientWidth;
            const targetFontSize = Math.min(baseFontSizeRef.current, Math.max(5, Math.floor(w / 45)));
            term.options.fontSize = targetFontSize;
          }
          setTimeout(() => { try { fitAddon.fit(); } catch (e) {} }, 10);
        }
      };

      window.ipcRenderer.on('theme-updated', handleThemeUpdated);

      const resizeObserver = new ResizeObserver((entries) => {
        if (!entries.length) return;
        const w = entries[0].contentRect.width;
        const targetFontSize = Math.min(baseFontSizeRef.current, Math.max(5, Math.floor(w / 45)));

        if (term.options.fontSize !== targetFontSize) {
          term.options.fontSize = targetFontSize;
        }

        try { fitAddon.fit(); } catch (e) {}
      });
      resizeObserver.observe(terminalContainerRef.current);

      return () => {
        onDataDisposable.dispose();
        onResizeDisposable.dispose();
        window.ipcRenderer.off('shell-data', handleShellData);
        window.ipcRenderer.off('shell-reset', handleShellReset);
        window.ipcRenderer.off('theme-updated', handleThemeUpdated);
        resizeObserver.disconnect();
        term.dispose();
        termRef.current = null;
      };
    }
  }, [panel.type, panel.id]);

  useEffect(() => {
    if (panel.type !== 'shell' || !termRef.current) return;

    termRef.current.options.disableStdin = !isSelected;

    if (isSelected) {
      setTimeout(() => {
        termRef.current?.focus();
      }, 0);
    }
  }, [panel.type, isSelected]);

  useEffect(() => {
    handleNavigateRef.current = (e: any) => {
      setUrlInput(e.url);
      // In-page navigations of subframes do not change the panel URL.
      if (panel.type === 'chromium' && e.isMainFrame !== false) onBrowserNavigate?.(panel.id, e.url);
    };
  });

  useEffect(() => {
    if (panel.type !== 'chromium') return;

    const nextTarget = panel.metadata.initial_target || 'https://www.google.com';
    setUrlInput(nextTarget);

    if (webviewRef.current) {
      try {
        const currentUrl = typeof webviewRef.current.getURL === 'function' ? webviewRef.current.getURL() : '';
        if (currentUrl !== nextTarget) {
          webviewRef.current.loadURL(nextTarget);
        }
      } catch (error) {
      }
    }
  }, [panel.type, panel.metadata.initial_target]);

  const webviewConsoleListenerRef = useRef<((event: { message?: unknown }) => void) | null>(null);

  const webviewCallbackRef = React.useCallback((node: any) => {
    if (webviewRef.current) {
      try {
        webviewRef.current.removeEventListener('did-navigate', handleNavigateWrapper);
        webviewRef.current.removeEventListener('did-navigate-in-page', handleNavigateWrapper);
        if (webviewConsoleListenerRef.current) {
          webviewRef.current.removeEventListener('console-message', webviewConsoleListenerRef.current);
          webviewConsoleListenerRef.current = null;
        }
      } catch (err) {
      }
    }

    webviewRef.current = node;

    if (panel.type === 'chromium') {
      registerBrowserPanel(panel.id, node || null);
    }

    if (node) {
      node.addEventListener('did-navigate', handleNavigateWrapper);
      node.addEventListener('did-navigate-in-page', handleNavigateWrapper);

      if (panel.type === 'chromium') {
        const onConsoleMessage = (event: { message?: unknown }) => {
          appendConsole(panel.id, String(event?.message ?? ''));
        };
        webviewConsoleListenerRef.current = onConsoleMessage;
        node.addEventListener('console-message', onConsoleMessage);

        // The main process attaches the DevTools protocol to this webview to
        // record network traffic (`terminus browser network`). Attaching is
        // idempotent, so it is safe on every dom-ready.
        node.addEventListener('dom-ready', () => {
          try {
            const webContentsId = node.getWebContentsId();
            window.ipcRenderer.invoke('browser:attach-cdp', { panelId: panel.id, webContentsId }).catch(() => undefined);
          } catch {
            // Webview not attached yet; the next dom-ready retries.
          }
        });
      }
    }
  }, [panel.type, panel.id]);

  function handleNavigateWrapper(e: any) {
    if (handleNavigateRef.current) {
      handleNavigateRef.current(e);
    }
  }

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let url = urlInput.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      url = `https://${url}`;
    }
    if (webviewRef.current) {
      webviewRef.current.loadURL(url);
    }
    setUrlInput(url);
  };

  const handleReload = () => {
    if (webviewRef.current) {
      webviewRef.current.reload();
    }
  };

  const handleGoBack = () => {
    if (webviewRef.current && webviewRef.current.canGoBack()) {
      webviewRef.current.goBack();
    }
  };

  const handleGoForward = () => {
    if (webviewRef.current && webviewRef.current.canGoForward()) {
      webviewRef.current.goForward();
    }
  };

  const assignRootRef = (node: HTMLDivElement | null) => {
    panelRootRef.current = node;

    if (typeof ref === 'function') {
      ref(node);
      return;
    }

    if (ref) {
      ref.current = node;
    }
  };

  const startManualResize = (e: React.PointerEvent, mode: 'width' | 'height' | 'both') => {
    e.preventDefault();
    e.stopPropagation();

    if (!panelRootRef.current) return;

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const startCols = Math.max(1, panel.colSpan || 3);
    const startRows = Math.max(1, panel.rowSpan || 1);
    const rect = panelRootRef.current.getBoundingClientRect();
    const colUnit = Math.max(1, rect.width / startCols);
    const rowUnit = Math.max(1, rect.height / startRows);

    const emitResize = (nextCols: number, nextRows: number, commit = false) => {
      if (onManualResize) {
        onManualResize(panel.id, nextCols, nextRows, commit);
      } else if (commit && onUpdateSpans) {
        onUpdateSpans(panel.id, nextCols, nextRows);
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;

      const nextCols = mode === 'height'
        ? startCols
        : Math.max(1, startCols + Math.round(deltaX / colUnit));
      const nextRows = mode === 'width'
        ? startRows
        : Math.max(1, startRows + Math.round(deltaY / rowUnit));

      emitResize(nextCols, nextRows, false);
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      const deltaX = upEvent.clientX - startX;
      const deltaY = upEvent.clientY - startY;

      const nextCols = mode === 'height'
        ? startCols
        : Math.max(1, startCols + Math.round(deltaX / colUnit));
      const nextRows = mode === 'width'
        ? startRows
        : Math.max(1, startRows + Math.round(deltaY / rowUnit));

      emitResize(nextCols, nextRows, true);

      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);

      if (panelRootRef.current?.hasPointerCapture(pointerId)) {
        panelRootRef.current.releasePointerCapture(pointerId);
      }

      setIsPointerResizing(false);
    };

    panelRootRef.current.setPointerCapture(pointerId);
    setIsPointerResizing(true);
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
  };

  return (
    <div
      ref={assignRootRef}
      style={style}
      className={`flex h-full w-full flex-col overflow-hidden rounded-[2px] border bg-panel terminal-panel-container ${panel.type === 'chromium' ? 'is-browser-panel' : ''} ${isSelected ? 'border-accent shadow-[0_0_0_1px_color-mix(in_srgb,var(--theme-accent)_30%,transparent)]' : 'border-line'} ${className}`}
      {...rest}
    >
      <header
        className="terminal-panel-drag-handle h-[28px] shrink-0 border-b border-line flex items-center px-3 gap-2 bg-panel cursor-grab active:cursor-grabbing group select-none"
        onContextMenu={onContextMenu}
        onClick={() => onSelectPanel && onSelectPanel(panel.id)}
      >
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${panel.status === 'run' ? 'bg-accent' : panel.status === 'wait' ? 'bg-warn' : panel.status === 'on' ? 'bg-ok' : 'bg-fg-dim'}`} />
        <span className="text-[11px] text-fg font-medium tracking-[0.05em]">{panel.name}</span>
        {panel.metadata.runtime_role === 'orchestrator' && (
          <span className="text-[8px] text-accent border border-accent/30 px-1 py-0.5 font-mono uppercase">ORCHESTRATOR</span>
        )}
        {panel.metadata.runtime_role === 'worker' && (
          <span className="text-[8px] text-fg-dim border border-line px-1 py-0.5 font-mono uppercase">WORKER</span>
        )}
        {panel.type === 'android' && (
          <span className="text-[8px] text-ok border border-ok/30 px-1 py-0.5 font-mono uppercase">ADB {panel.metadata.android_serial}</span>
        )}
        <span className="text-[9px] text-accent/50 font-mono tracking-normal ml-1 lowercase">[{panel.id}]</span>

        <div className="flex-1" />
        <div className="flex items-center gap-2 text-fg-dim opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onPointerDown={(e) => { e.stopPropagation(); onToggleSize && onToggleSize(panel.id); }}
            className={`hover:text-fg text-[12px] transition-colors ${panel.span && panel.span !== 'normal' ? 'text-accent' : ''}`}
            title={`Size: ${panel.span || 'normal'} (Click to resize)`}
          >
            ⤢
          </button>
          <button
            onPointerDown={(e) => { e.stopPropagation(); onClose(panel.id); }}
            className="hover:text-fg text-[14px] leading-none"
          >
            ×
          </button>
        </div>
      </header>

      {panel.type === 'android' ? (
        <AndroidScreen serial={panel.metadata.android_serial || ''} isSelected={isSelected} />
      ) : panel.type === 'chromium' ? (
        <div className="flex-1 flex flex-col min-h-0 bg-panel">
          <div className="h-[30px] border-b border-line flex items-center px-3 bg-panel gap-3 select-none">
            <div className="flex gap-1.5 shrink-0">
              <button
                onClick={handleGoBack}
                className="text-fg-dim text-[11px] cursor-pointer hover:text-fg transition-colors"
                title="Back"
              >
                ◀
              </button>
              <button
                onClick={handleGoForward}
                className="text-fg-dim text-[11px] cursor-pointer hover:text-fg transition-colors"
                title="Forward"
              >
                ▶
              </button>
            </div>

            <button
              onClick={handleReload}
              className="text-fg-dim text-[11px] cursor-pointer hover:text-fg transition-colors shrink-0"
              title="Reload"
            >
              ↻
            </button>

            <form onSubmit={handleUrlSubmit} className="flex-1 flex m-0">
              <div className="flex-1 bg-bg border border-line px-2.5 py-0.5 rounded-[2px] text-[10px] font-mono text-fg-dim flex items-center gap-1.5 focus-within:border-accent transition-colors">
                <span className="text-ok text-[9px] select-none">L</span>
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  className="flex-1 bg-transparent border-none outline-none text-fg font-mono text-[10px]"
                />
              </div>
            </form>
          </div>

          <div className="flex-1 relative overflow-hidden bg-white">
            <div className={`panel-browser-overlay absolute inset-0 z-50 bg-transparent ${isPointerResizing ? 'block' : 'hidden'}`} />
            <webview
              ref={webviewCallbackRef}
              src={panel.metadata.initial_target || 'https://www.google.com'}
              className="absolute inset-0 w-full h-full"
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 bg-panel relative overflow-hidden">
          <div
            className="flex-1 p-2 relative"
          >
            {!isSelected && (
              <button
                type="button"
                onClick={() => onSelectPanel && onSelectPanel(panel.id)}
                className="absolute inset-0 z-20 bg-transparent cursor-default border-none"
                aria-label="Select terminal"
              />
            )}
            <div
              ref={terminalContainerRef}
              className="w-full h-full"
              style={{ overflow: 'hidden' }}
            />
          </div>
        </div>
      )}

      <div
        className="panel-edge-resize panel-edge-resize-e"
        onPointerDown={(e) => startManualResize(e, 'width')}
      />
      <div
        className="panel-edge-resize panel-edge-resize-s"
        onPointerDown={(e) => startManualResize(e, 'height')}
      />
      <div
        className="panel-edge-resize panel-edge-resize-se"
        onPointerDown={(e) => startManualResize(e, 'both')}
      />
    </div>
  );
});

TerminalPanel.displayName = 'TerminalPanel';
