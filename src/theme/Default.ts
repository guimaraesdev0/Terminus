type ThemeColors = {
  bg: string;
  panel: string;
  line: string;
  'line-2': string;
  'line-soft': string;
  fg: string;
  'fg-mid': string;
  'fg-dim': string;
  'fg-faint': string;
  accent: string;
  'accent-dim': string;
  'accent-ghost': string;
  ok: string;
  warn: string;
  err: string;
};

type ThemeFonts = {
  mono: string;
};

export interface Theme {
  name: string;
  colors: ThemeColors;
  fonts: ThemeFonts;
  settings?: { dotGrid?: boolean };
  terminal?: { fontFamily?: string; fontSize?: number };
}

export const DefaultTheme: Theme = {
  name: 'OLED',
  colors: {
    bg: '#000000',
    panel: '#050505',
    line: '#1a1a1a',
    'line-2': '#262626',
    'line-soft': '#111111',
    fg: '#e6e6e6',
    'fg-mid': '#8a8a8a',
    'fg-dim': '#555555',
    'fg-faint': '#2f2f2f',
    accent: '#a78bfa',
    'accent-dim': 'rgba(167, 139, 250, 0.55)',
    'accent-ghost': 'rgba(167, 139, 250, 0.12)',
    ok: '#6ee7b7',
    warn: '#fcd34d',
    err: '#fda4af',
  },
  fonts: {
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  settings: {
    dotGrid: false
  }
};

export const DarkTheme: Theme = {
  ...DefaultTheme,
  name: 'Dark',
  colors: {
    ...DefaultTheme.colors,
    bg: '#181818',
    panel: '#1e1e1e',
    line: '#2b2b2b',
    'line-2': '#383838',
    'line-soft': '#242424',
    fg: '#e6e6e6',
    'fg-mid': '#8a8a8a',
    'fg-dim': '#555555',
    'fg-faint': '#333333',
    accent: '#a78bfa',
    'accent-dim': 'rgba(167, 139, 250, 0.55)',
    'accent-ghost': 'rgba(167, 139, 250, 0.12)',
    ok: '#6ee7b7',
    warn: '#fcd34d',
    err: '#fda4af',
  }
};

export const WhiteTheme: Theme = {
  ...DefaultTheme,
  name: 'White',
  colors: {
    bg: '#f7f8fb',
    panel: '#ffffff',
    line: '#d7dce5',
    'line-2': '#c6ceda',
    'line-soft': '#e8ebf0',
    fg: '#111827',
    'fg-mid': '#4b5563',
    'fg-dim': '#6b7280',
    'fg-faint': '#a6adba',
    accent: '#2563eb',
    'accent-dim': 'rgba(37, 99, 235, 0.38)',
    'accent-ghost': 'rgba(37, 99, 235, 0.11)',
    ok: '#059669',
    warn: '#d97706',
    err: '#dc2626',
  }
};

export function hexToRgba(hex: string, alpha: number) {
  let cleanHex = hex.startsWith('#') ? hex.slice(1) : hex;
  if (cleanHex.length === 3) {
    cleanHex = cleanHex.split('').map(char => char + char).join('');
  }
  
  const r = parseInt(cleanHex.slice(0, 2), 16);
  const g = parseInt(cleanHex.slice(2, 4), 16);
  const b = parseInt(cleanHex.slice(4, 6), 16);
  
  if (isNaN(r) || isNaN(g) || isNaN(b)) {
    return `rgba(167, 139, 250, ${alpha})`; // fallback
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export async function loadTheme(): Promise<Theme> {
  try {
    // Attempt to load from the user's local PC via Electron IPC
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const localTheme = await (window as any).ipcRenderer.invoke('get-theme');
    if (localTheme) {
      return localTheme as Theme;
    }
  } catch (err) {
    console.warn('Failed to load local theme via IPC, using default.', err);
  }
  return DarkTheme;
}

export async function saveTheme(theme: Theme): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (window as any).ipcRenderer.invoke('save-theme', theme);
  } catch (err) {
    console.warn('Failed to save local theme via IPC.', err);
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const isWhiteTheme = theme.name.toLowerCase() === 'white';
  root.dataset.themeMode = isWhiteTheme ? 'white' : 'dark';

  // Apply colors
  Object.entries(theme.colors).forEach(([key, value]) => {
    root.style.setProperty(`--theme-${key}`, value);
  });

  // Apply fonts
  Object.entries(theme.fonts).forEach(([key, value]) => {
    root.style.setProperty(`--theme-${key}`, value);
  });

  // Apply dot grid setting (off by default)
  if (theme.settings?.dotGrid === true) {
    const dotColor = isWhiteTheme ? 'rgba(17, 24, 39, 0.12)' : 'rgba(255, 255, 255, 0.105)';
    root.style.setProperty('--theme-bg-dots', `radial-gradient(circle, ${dotColor} 1.05px, transparent 1.42px) 0 0 / 22px 22px, var(--theme-bg)`);
  } else {
    root.style.setProperty('--theme-bg-dots', `var(--theme-bg)`);
  }
}
