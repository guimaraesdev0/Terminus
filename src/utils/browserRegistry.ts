export interface BrowserWebview {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  capturePage(): Promise<{ toDataURL(): string }>;
  getURL(): string;
  getTitle(): string;
  reload(): void;
  goBack(): boolean;
  goForward(): boolean;
  canGoBack(): boolean;
  canGoForward(): boolean;
  isLoading(): boolean;
  loadURL(url: string): Promise<void>;
  addEventListener(type: string, listener: (event: BrowserWebviewEvent) => void): void;
  removeEventListener(type: string, listener: (event: BrowserWebviewEvent) => void): void;
}

export interface BrowserWebviewEvent {
  message?: string;
  url?: string;
  [key: string]: unknown;
}

const registry = new Map<string, BrowserWebview>();
const consoleBuffers = new Map<string, string[]>();

export const registerBrowserPanel = (panelId: string, webview: BrowserWebview | null) => {
  if (webview) {
    registry.set(panelId, webview);
  } else {
    registry.delete(panelId);
  }
};

export const unregisterBrowserPanel = (panelId: string) => {
  registry.delete(panelId);
  consoleBuffers.delete(panelId);
};

export const getBrowserPanel = (panelId: string): BrowserWebview | null => registry.get(panelId) ?? null;

export const listBrowserPanels = (): string[] => Array.from(registry.keys());

export const appendConsole = (panelId: string, message: string) => {
  const buffer = consoleBuffers.get(panelId) ?? [];
  buffer.push(message);
  if (buffer.length > 500) buffer.shift();
  consoleBuffers.set(panelId, buffer);
};

export const getConsoleBuffer = (panelId: string, limit = 200): string[] =>
  (consoleBuffers.get(panelId) ?? []).slice(-limit);

export const clearConsoleBuffer = (panelId: string) => {
  consoleBuffers.delete(panelId);
};
