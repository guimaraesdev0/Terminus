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
let nextWebContentsId = 100;

function enhanceWebviewElement(el: HTMLElement): void {
  if ((el as any).__terminusEnhanced) return;
  (el as any).__terminusEnhanced = true;

  const iframe = document.createElement('iframe');
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = 'none';
  iframe.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads'
  );

  let currentUrl = 'terminus://start';
  let loading = false;
  let historyStack: string[] = [];
  let historyIndex = -1;
  const webContentsId = nextWebContentsId++;

  const resolveTargetUrl = (url: string): string => {
    if (url === 'terminus://start') {
      return cachedStartPageUrl || 'about:blank';
    }
    return url;
  };

  const ensureIframeAttached = () => {
    if (!iframe.parentElement) {
      el.style.display = 'block';
      el.appendChild(iframe);
    }
  };

  iframe.addEventListener('load', () => {
    loading = false;
    const navEvent = new CustomEvent('did-navigate', {
      detail: { url: currentUrl, isMainFrame: true }
    });
    Object.assign(navEvent, { url: currentUrl, isMainFrame: true });
    el.dispatchEvent(navEvent);
    el.dispatchEvent(new CustomEvent('dom-ready'));
  });

  const loadURL = async (url: string): Promise<void> => {
    ensureIframeAttached();
    loading = true;
    currentUrl = url;
    if (historyStack[historyIndex] !== url) {
      historyStack = historyStack.slice(0, historyIndex + 1);
      historyStack.push(url);
      historyIndex = historyStack.length - 1;
    }
    iframe.src = resolveTargetUrl(url);
  };

  const origSetAttribute = el.setAttribute.bind(el);
  el.setAttribute = (name: string, value: string) => {
    origSetAttribute(name, value);
    if (name.toLowerCase() === 'src' && value && historyStack.length === 0) {
      void loadURL(value);
    }
  };

  Object.assign(el, {
    loadURL,
    getURL: () => currentUrl,
    getTitle: () => {
      try {
        return iframe.contentDocument?.title || currentUrl;
      } catch {
        return currentUrl;
      }
    },
    isLoading: () => loading,
    reload: () => {
      loading = true;
      try {
        iframe.contentWindow?.location.reload();
      } catch {
        iframe.src = resolveTargetUrl(currentUrl);
      }
    },
    canGoBack: () => historyIndex > 0,
    goBack: () => {
      if (historyIndex <= 0) return false;
      historyIndex -= 1;
      currentUrl = historyStack[historyIndex];
      iframe.src = resolveTargetUrl(currentUrl);
      return true;
    },
    canGoForward: () => historyIndex < historyStack.length - 1,
    goForward: () => {
      if (historyIndex >= historyStack.length - 1) return false;
      historyIndex += 1;
      currentUrl = historyStack[historyIndex];
      iframe.src = resolveTargetUrl(currentUrl);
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
        }
      } catch {
        // Cross-origin frame
      }
      return 'style-id';
    },
    executeJavaScript: async (code: string) => {
      try {
        const win = iframe.contentWindow as any;
        if (win && typeof win.eval === 'function') {
          return await win.eval(code);
        }
      } catch {
        // Cross-origin frame
      }
      return null;
    },
    capturePage: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(320, el.clientWidth || 800);
      canvas.height = Math.max(240, el.clientHeight || 600);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#e4e4e7';
        ctx.font = '13px monospace';
        ctx.fillText(`Terminus Browser Portal: ${currentUrl}`, 20, 36);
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
      const el = origCreateElement(tagName, options);
      if (typeof tagName === 'string' && tagName.toLowerCase() === 'webview') {
        enhanceWebviewElement(el);
      }
      return el;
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

  const ipcInvoke = async (channel: string, ...args: any[]): Promise<any> => {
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
}

installTauriBridge();
