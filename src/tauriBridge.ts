import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

type IpcListener = (event: unknown, ...args: any[]) => void;

const WHISPER_MODELS: Record<string, string> = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
  medium: 'Xenova/whisper-medium',
  'large-v3-turbo': 'onnx-community/whisper-large-v3-turbo'
};

const WHISPER_LANGUAGE_ALIASES: Record<string, string> = {
  'pt-BR': 'pt',
  'pt-PT': 'pt',
  'en-US': 'en',
  'en-GB': 'en',
  'es-ES': 'es',
  'fr-FR': 'fr',
  'de-DE': 'de',
  'it-IT': 'it',
  'ja-JP': 'ja',
  'zh-CN': 'zh',
  'ru-RU': 'ru',
  'ko-KR': 'ko',
  'nl-NL': 'nl',
  'pl-PL': 'pl',
  'sv-SE': 'sv',
  'tr-TR': 'tr',
  'ar-SA': 'ar',
  'hi-IN': 'hi'
};

const toWhisperLanguage = (language: string): string =>
  WHISPER_LANGUAGE_ALIASES[language] || language.split('-')[0] || 'en';

let cachedStartPageUrl: string | null = null;
let cachedBridgeOrigin: string | null = null;
let nextWebContentsId = 100;
let nextExecId = 1;

function enhanceWebviewElement(el: HTMLElement): void {
  if ((el as any).__terminusEnhanced) return;
  (el as any).__terminusEnhanced = true;

  el.style.display = 'block';
  el.style.backgroundColor = '#050505';

  const iframe = document.createElement('iframe');
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = 'none';
  iframe.style.display = 'block';
  iframe.style.backgroundColor = '#050505';

  let currentUrl = '';
  let currentTitle = 'Terminus — Browser';
  let loading = false;
  let historyStack: string[] = [];
  let historyIndex = -1;
  let panelId = 'default';
  const webContentsId = nextWebContentsId++;
  const pendingExecs = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  const extractPanelId = () => {
    const part = el.getAttribute('partition') || '';
    const prefix = 'persist:terminus-browser-';
    if (part.startsWith(prefix)) {
      panelId = part.slice(prefix.length) || 'default';
    }
  };

  const resolveTargetUrl = (url: string): string => {
    extractPanelId();
    if (!url || url.startsWith('terminus://')) {
      return cachedStartPageUrl || '/browser-start.html';
    }
    if (url === 'about:blank') {
      return 'about:blank';
    }
    try {
      const parsed = new URL(url);
      const isLocal =
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]';
      if (!isLocal && cachedBridgeOrigin) {
        return `${cachedBridgeOrigin}/browser-proxy?panelId=${encodeURIComponent(panelId)}&url=${encodeURIComponent(url)}`;
      }
    } catch {
      // Fall through
    }
    return url;
  };

  window.addEventListener('message', (event) => {
    if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.__terminusType === 'title' && typeof data.title === 'string') {
      currentTitle = data.title || currentUrl;
    } else if (data.__terminusType === 'console' && typeof data.message === 'string') {
      const consoleEvt = new CustomEvent('console-message');
      Object.assign(consoleEvt, { message: data.message });
      el.dispatchEvent(consoleEvt);
    } else if (data.__terminusType === 'navigate' && typeof data.url === 'string') {
      void loadURL(data.url);
    } else if (data.__terminusType === 'canvas-zoom' && typeof data.deltaY === 'number') {
      const rect = iframe.getBoundingClientRect();
      const zoomEvent = new CustomEvent('terminus-canvas-zoom', {
        bubbles: true,
        detail: {
          clientX: rect.left + (typeof data.clientX === 'number' ? data.clientX : 0),
          clientY: rect.top + (typeof data.clientY === 'number' ? data.clientY : 0),
          deltaY: data.deltaY
        }
      });
      el.dispatchEvent(zoomEvent);
    } else if (data.__terminusType === 'exec-js-result' && typeof data.execId === 'number') {
      const pending = pendingExecs.get(data.execId);
      if (pending) {
        pendingExecs.delete(data.execId);
        if (typeof data.title === 'string' && data.title) {
          currentTitle = data.title;
        }
        if (data.ok) {
          pending.resolve(data.result);
        } else {
          pending.reject(new Error(data.error || 'Script execution failed'));
        }
      }
    }
  });

  iframe.addEventListener('load', () => {
    loading = false;
    try {
      if (iframe.contentDocument?.title) {
        currentTitle = iframe.contentDocument.title;
      }
    } catch {
      // Cross-origin frame
    }
    try {
      const loaded = new URL(iframe.src);
      const proxied = loaded.searchParams.get('url');
      if (loaded.pathname === '/browser-proxy' && proxied) {
        currentUrl = proxied;
      }
    } catch {
      // Keep the last requested URL when the frame location is opaque.
    }
    const navUrl = currentUrl || 'terminus://browser/start';
    const navEvent = new CustomEvent('did-navigate', {
      detail: { url: navUrl, isMainFrame: true }
    });
    Object.assign(navEvent, { url: navUrl, isMainFrame: true });
    el.dispatchEvent(navEvent);
    el.dispatchEvent(new CustomEvent('dom-ready'));
  });

  const performNavigation = (url: string) => {
    if (!el.isConnected) {
      requestAnimationFrame(() => performNavigation(url));
      return;
    }
    if (!iframe.parentElement) {
      el.appendChild(iframe);
    }
    iframe.src = resolveTargetUrl(url);
  };

  const loadURL = async (url: string): Promise<void> => {
    const target = url || 'terminus://browser/start';
    loading = true;
    currentUrl = target;
    if (historyStack[historyIndex] !== target) {
      historyStack = historyStack.slice(0, historyIndex + 1);
      historyStack.push(target);
      historyIndex = historyStack.length - 1;
    }
    performNavigation(target);
  };

  const origSetAttribute = el.setAttribute.bind(el);
  el.setAttribute = (name: string, value: string) => {
    origSetAttribute(name, value);
    if (name.toLowerCase() === 'src' && value) {
      if (!currentUrl || currentUrl !== value) {
        void loadURL(value);
      }
    }
  };

  Object.defineProperty(el, 'src', {
    get() {
      return currentUrl || 'terminus://browser/start';
    },
    set(value: string) {
      if (value) {
        origSetAttribute('src', value);
        if (!currentUrl || currentUrl !== value) {
          void loadURL(value);
        }
      }
    },
    configurable: true
  });

  requestAnimationFrame(() => {
    if (!currentUrl) {
      const initialAttr = el.getAttribute('src');
      void loadURL(initialAttr || 'terminus://browser/start');
    }
  });

  Object.assign(el, {
    loadURL,
    getURL: () => currentUrl || 'terminus://browser/start',
    getTitle: () => {
      try {
        return iframe.contentDocument?.title || currentTitle || currentUrl;
      } catch {
        return currentTitle || currentUrl;
      }
    },
    isLoading: () => loading,
    reload: () => {
      loading = true;
      performNavigation(currentUrl || 'terminus://browser/start');
    },
    canGoBack: () => historyIndex > 0,
    goBack: () => {
      if (historyIndex <= 0) return false;
      historyIndex -= 1;
      currentUrl = historyStack[historyIndex];
      performNavigation(currentUrl);
      return true;
    },
    canGoForward: () => historyIndex < historyStack.length - 1,
    goForward: () => {
      if (historyIndex >= historyStack.length - 1) return false;
      historyIndex += 1;
      currentUrl = historyStack[historyIndex];
      performNavigation(currentUrl);
      return true;
    },
    getWebContentsId: () => webContentsId,
    insertCSS: async (css: string) => {
      try {
        const doc = iframe.contentDocument;
        if (doc) {
          const style = doc.createElement('style');
          style.textContent = css;
          doc.head?.appendChild(style);
          return 'style-id';
        }
      } catch {
        // Cross-origin frame
      }
      iframe.contentWindow?.postMessage({ __terminusType: 'insert-css', css }, '*');
      return 'style-id';
    },
    executeJavaScript: async (code: string) => {
      try {
        const win = iframe.contentWindow as any;
        if (win && win.document && typeof win.eval === 'function') {
          return await win.eval(code);
        }
      } catch {
        // Use postMessage bridge when frame is on bridge origin
      }
      if (!iframe.contentWindow) return null;
      const execId = nextExecId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingExecs.delete(execId);
          resolve(null);
        }, 5000);
        pendingExecs.set(execId, {
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          }
        });
        iframe.contentWindow?.postMessage({ __terminusType: 'exec-js', execId, code }, '*');
      });
    },
    capturePage: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(320, el.clientWidth || 800);
      canvas.height = Math.max(240, el.clientHeight || 600);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#050505';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#e6e6e6';
        ctx.font = '13px monospace';
        ctx.fillText(`Terminus Browser Portal: ${currentUrl || 'terminus://start'}`, 20, 36);
      }
      return {
        toDataURL: () => canvas.toDataURL('image/png')
      };
    }
  });
}

// On-demand WebAssembly Whisper transcriber so the app binary stays lightweight
class BrowserWhisperRuntime {
  private transcriber: ((audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text?: string }>) | null = null;
  private loadedModel: string | null = null;
  private status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string } = { state: 'idle' };
  private emitStatus: (status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void;

  constructor(emitStatus: (status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) {
    this.emitStatus = emitStatus;
  }

  getStatus() {
    return this.status;
  }

  private setStatus(next: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) {
    this.status = next;
    this.emitStatus(next);
  }

  async loadModel(modelSize?: string): Promise<void> {
    const size = modelSize && modelSize in WHISPER_MODELS ? modelSize : 'base';
    const modelId = WHISPER_MODELS[size] ?? WHISPER_MODELS.base;
    if (this.loadedModel === modelId && this.transcriber) return;

    this.setStatus({
      state: 'loading',
      message: `Loading Whisper ${size} model (downloads on first use).`
    });

    try {
      const importEsm = new Function('url', 'return import(url)') as (url: string) => Promise<any>;
      const transformers: any = await importEsm(
        'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/+esm'
      );
      if (transformers.env) {
        transformers.env.allowLocalModels = false;
        transformers.env.allowRemoteModels = true;
      }
      this.transcriber = await transformers.pipeline('automatic-speech-recognition', modelId);
      this.loadedModel = modelId;
      this.setStatus({ state: 'ready' });
    } catch (error) {
      this.transcriber = null;
      this.loadedModel = null;
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus({ state: 'error', message });
      throw error;
    }
  }

  async transcribe(audio: Float32Array, language: string): Promise<string> {
    if (!this.transcriber) {
      await this.loadModel();
    }
    if (!this.transcriber) {
      throw new Error('Speech model failed to load.');
    }
    const result = await this.transcriber(audio, {
      language: toWhisperLanguage(language),
      task: 'transcribe',
      return_timestamps: false
    });
    return (result?.text ?? '').trim();
  }
}

export function installTauriBridge(): void {
  if (typeof window === 'undefined' || (window as any).ipcRenderer) {
    return;
  }

  if (typeof document !== 'undefined') {
    const origCreateElement = document.createElement.bind(document);
    document.createElement = function (tagName: string, options?: ElementCreationOptions): HTMLElement {
      if (typeof tagName === 'string' && tagName.toLowerCase() === 'webview') {
        const div = origCreateElement('div', options);
        enhanceWebviewElement(div);
        return div;
      }
      return origCreateElement(tagName, options);
    } as typeof document.createElement;
  }

  const channelListeners = new Map<string, Set<IpcListener>>();
  const channelUnlisten = new Map<string, Promise<UnlistenFn | null>>();

  const dispatchLocalEvent = (channel: string, payload: unknown) => {
    const set = channelListeners.get(channel);
    if (!set) return;
    const fakeEvent = { sender: null };
    for (const listener of Array.from(set)) {
      try {
        listener(fakeEvent, payload);
      } catch (err) {
        console.error(`[tauriBridge] listener error on ${channel}:`, err);
      }
    }
  };

  const whisper = new BrowserWhisperRuntime((status) => {
    dispatchLocalEvent('speech:model-status', status);
  });

  const ensureChannelSubscription = (channel: string) => {
    if (channelUnlisten.has(channel)) return;
    const sub = listen(channel, (event) => {
      dispatchLocalEvent(channel, event.payload);
    }).catch((err) => {
      console.warn(`[tauriBridge] listen(${channel}) unavailable:`, err);
      return null;
    });
    channelUnlisten.set(channel, sub);
  };

  const shellWriteTail = new Map<string, Promise<unknown>>();

  const ipcInvoke = async (channel: string, ...args: any[]): Promise<any> => {
    if (channel === 'write-to-shell') {
      const payload = args[0] ?? {};
      const id = String(payload.id ?? '');
      const previous = shellWriteTail.get(id) ?? Promise.resolve();
      const run = previous.catch(() => undefined).then(() => ipcInvokeNow(channel, args));
      shellWriteTail.set(id, run);
      return run;
    }
    return ipcInvokeNow(channel, args);
  };

  const ipcInvokeNow = async (channel: string, args: any[]): Promise<any> => {
    if (channel === 'speech:get-model-status') {
      return whisper.getStatus();
    }
    if (channel === 'speech:load-model') {
      try {
        const speechCfg = await invoke<any>('ipc_invoke', {
          channel: 'speech:get-config',
          args: []
        });
        await whisper.loadModel(speechCfg?.speech?.modelSize || speechCfg?.model);
        return { success: true, status: whisper.getStatus() };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
          status: whisper.getStatus()
        };
      }
    }
    if (channel === 'speech:transcribe') {
      try {
        const payload = args[0] ?? {};
        const audio =
          payload.audio instanceof Float32Array
            ? payload.audio
            : new Float32Array(payload.audio || []);
        const language = typeof payload.language === 'string' ? payload.language : 'pt-BR';
        const text = await whisper.transcribe(audio, language);
        return { success: true, text };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }

    const res = await invoke<any>('ipc_invoke', { channel, args });
    if (channel === 'browser:prepare' && res?.startUrl) {
      cachedStartPageUrl = res.startUrl;
      try {
        cachedBridgeOrigin = new URL(res.startUrl).origin;
      } catch {
        cachedBridgeOrigin = null;
      }
    }
    return res;
  };

  const ipcRenderer = {
    on(channel: string, listener: IpcListener) {
      let set = channelListeners.get(channel);
      if (!set) {
        set = new Set();
        channelListeners.set(channel, set);
      }
      set.add(listener);
      ensureChannelSubscription(channel);
      return this;
    },
    off(channel: string, listener: IpcListener) {
      const set = channelListeners.get(channel);
      if (!set) return this;
      set.delete(listener);
      if (set.size === 0) {
        channelListeners.delete(channel);
        const unlistenPromise = channelUnlisten.get(channel);
        channelUnlisten.delete(channel);
        if (unlistenPromise) {
          unlistenPromise.then((fn) => fn && fn()).catch(() => undefined);
        }
      }
      return this;
    },
    send(channel: string, ...args: any[]) {
      void ipcInvoke(channel, ...args).catch((err) => {
        console.warn(`[tauriBridge] send(${channel}) failed:`, err);
      });
    },
    invoke(channel: string, ...args: any[]) {
      return ipcInvoke(channel, ...args);
    }
  };

  (window as any).ipcRenderer = ipcRenderer;

  if (!(window as any).systemInfo) {
    (window as any).systemInfo = {
      getInfo: () => ipcInvoke('get-system-info'),
      getVersion: () => ipcInvoke('get-version'),
      getMemoryUsage: () => ipcInvoke('get-memory-usage'),
      openFeedback: (kind: 'bug' | 'suggestion' | 'portal', crashId?: string) =>
        ipcInvoke('open-feedback', kind, crashId),
      saveCrashReport: (report: unknown) => ipcInvoke('save-crash-report', report)
    };
  }

  // Native WebView zoom shortcuts (Ctrl/Cmd + / - / 0) matching Electron's before-input-event
  let currentZoomLevel = 0;
  window.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod || event.altKey) return;

      const isZoomIn =
        event.key === '+' ||
        event.key === '=' ||
        event.code === 'Equal' ||
        event.code === 'NumpadAdd';
      const isZoomOut =
        event.key === '-' ||
        event.key === '_' ||
        event.code === 'Minus' ||
        event.code === 'NumpadSubtract';
      const isZoomReset = event.key === '0' || event.code === 'Numpad0';

      if (isZoomIn) {
        event.preventDefault();
        event.stopPropagation();
        void ipcInvoke('window-zoom-in')
          .then((res) => {
            if (typeof res?.level === 'number') currentZoomLevel = res.level;
          })
          .catch(() => undefined);
      } else if (isZoomOut) {
        event.preventDefault();
        event.stopPropagation();
        void ipcInvoke('window-zoom-out')
          .then((res) => {
            if (typeof res?.level === 'number') currentZoomLevel = res.level;
          })
          .catch(() => undefined);
      } else if (isZoomReset && currentZoomLevel !== 0) {
        event.preventDefault();
        event.stopPropagation();
        currentZoomLevel = 0;
        void ipcInvoke('window-zoom-reset').catch(() => undefined);
      }
    },
    { capture: true }
  );
}

installTauriBridge();
