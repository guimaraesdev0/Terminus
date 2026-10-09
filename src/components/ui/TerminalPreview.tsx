import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { Theme } from '../../theme/Default';
import { DEFAULT_TERMINAL_FONT_FAMILY } from '../../theme/preferences';

export function TerminalPreview({ theme }: { theme: Theme }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<string | null>('Starting your shell...');
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState('');
  useEffect(() => {
    if (!containerRef.current) return;
    const id = 'onboarding-' + crypto.randomUUID();
    let active = true;
    let started = false;
    setSessionId(id); setStatus('Starting your shell...'); setError(null);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const terminal = new Terminal({ disableStdin: true, cursorBlink: !reducedMotion.matches, fontFamily: DEFAULT_TERMINAL_FONT_FAMILY, fontSize: 12, scrollback: 1000 });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(containerRef.current);
    terminalRef.current = terminal; fitRef.current = fit;
    const handleData = (_event: unknown, payload: { id: string; text: string }) => {
      if (active && payload.id === id) terminal.write(payload.text);
    };
    const handleExit = (_event: unknown, payload: { id: string; exitCode: number }) => {
      if (active && payload.id === id) { started = false; terminal.options.disableStdin = true; setStatus('Terminal exited.'); setError('Restart the terminal to preview your prompt again.'); }
    };
    window.ipcRenderer.on('onboarding:terminal-data', handleData);
    window.ipcRenderer.on('onboarding:terminal-exit', handleExit);
    const input = terminal.onData((data) => {
      if (started) window.ipcRenderer.invoke('onboarding:terminal-write', { id, data }).catch((err: Error) => { if (active) setError(err.message); });
    });
    const syncDimensions = () => {
      if (started) void window.ipcRenderer.invoke('onboarding:terminal-resize', { id, cols: terminal.cols, rows: terminal.rows }).catch((err: Error) => { if (active) setError(err.message); });
    };
    const resize = terminal.onResize(syncDimensions);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(containerRef.current);
    const changeMotion = () => { terminal.options.cursorBlink = !reducedMotion.matches; };
    reducedMotion.addEventListener('change', changeMotion);
    window.ipcRenderer.invoke('onboarding:terminal-start', { id, cols: terminal.cols, rows: terminal.rows }).then(() => {
      if (!active) { void window.ipcRenderer.invoke('onboarding:terminal-stop', id).catch(() => undefined); return; }
      started = true; terminal.options.disableStdin = false; setStatus(null); fit.fit(); syncDimensions();
    }).catch((err: Error) => { if (active) { setStatus(null); setError(err.message); } });
    return () => {
      active = false; started = false;
      observer.disconnect(); resize.dispose(); input.dispose(); reducedMotion.removeEventListener('change', changeMotion);
      window.ipcRenderer.off('onboarding:terminal-data', handleData);
      window.ipcRenderer.off('onboarding:terminal-exit', handleExit);
      void window.ipcRenderer.invoke('onboarding:terminal-stop', id).catch(() => undefined);
      terminalRef.current = null; fitRef.current = null; terminal.dispose();
    };
  }, [attempt]);
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontFamily = theme.terminal?.fontFamily || DEFAULT_TERMINAL_FONT_FAMILY;
    terminal.options.fontSize = theme.terminal?.fontSize || 12;
    terminal.options.theme = {
      background: theme.colors.panel, foreground: theme.colors.fg, cursor: theme.colors.accent,
      cursorAccent: theme.colors.bg, selectionBackground: theme.colors['accent-ghost'],
      black: theme.colors.bg, red: theme.colors.err, green: theme.colors.ok, yellow: theme.colors.warn,
      blue: theme.colors.accent, magenta: theme.colors.accent, cyan: theme.colors.ok, white: theme.colors.fg,
      brightBlack: theme.colors['fg-dim'], brightWhite: theme.colors.fg
    };
    const frame = requestAnimationFrame(() => fitRef.current?.fit());
    return () => cancelAnimationFrame(frame);
  }, [theme, attempt]);
  return <div className="onboarding-terminal-preview-wrapper">
    <div ref={containerRef} className="onboarding-terminal-preview" data-session-id={sessionId} role="group" aria-label="Your terminal preview" />
    {status && !error && <p role="status" className="onboarding-terminal-status">{status}</p>}
    {error && <div role="alert" className="onboarding-terminal-error"><p>{error}</p><button type="button" className="onboarding-font-reset" onClick={() => setAttempt((value) => value + 1)}>Restart terminal</button></div>}
  </div>;
}
