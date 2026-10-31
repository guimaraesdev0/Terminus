import os from 'node:os';
import path from 'node:path';
import type { IPty, IDisposable } from 'node-pty';

type Spawn = typeof import('node-pty').spawn;
const dimension = (value: unknown, fallback: number, maximum: number) => typeof value === 'number' && Number.isInteger(value) ? Math.min(maximum, Math.max(2, value)) : fallback;

export class OnboardingTerminal {
  private current: { id: string; terminal: IPty; listeners: IDisposable[] } | null = null;

  constructor(
    private readonly spawn: Spawn,
    private readonly environment: () => Record<string, string>,
    private readonly send: (channel: string, payload: object) => void
  ) {}

  start(id: string, cols: unknown, rows: unknown) {
    if (!/^onboarding-[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid onboarding terminal id.');
    this.stop();
    const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash';
    const terminal = this.spawn(shell, process.platform === 'win32' ? [] : ['-il'], {
      name: 'xterm-256color', cwd: os.homedir(), env: this.environment(),
      cols: dimension(cols, 80, 500), rows: dimension(rows, 20, 200)
    });
    const current = { id, terminal, listeners: [] as IDisposable[] };
    this.current = current;
    current.listeners.push(terminal.onData((text) => {
      if (this.current === current) this.send('onboarding:terminal-data', { id, text });
    }));
    current.listeners.push(terminal.onExit(({ exitCode }) => {
      if (this.current !== current) return;
      this.current = null;
      current.listeners.forEach((listener) => listener.dispose());
      this.send('onboarding:terminal-exit', { id, exitCode });
    }));
    return { id, shell: path.basename(shell) };
  }

  write(id: string, data: unknown) {
    if (this.current?.id !== id) throw new Error('The preview terminal is no longer running.');
    if (typeof data !== 'string' || data.length > 65536) throw new Error('Invalid terminal input.');
    this.current.terminal.write(data);
  }

  resize(id: string, cols: unknown, rows: unknown) {
    if (this.current?.id === id) this.current.terminal.resize(dimension(cols, 80, 500), dimension(rows, 20, 200));
  }

  stop(id?: string) {
    const current = this.current;
    if (!current || (id && current.id !== id)) return;
    this.current = null;
    current.listeners.forEach((listener) => listener.dispose());
    try { current.terminal.kill(); } catch { /* The shell may have already exited. */ }
  }
}
