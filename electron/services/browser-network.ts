import { webContents, type WebContents } from 'electron';

// Attaches the Chrome DevTools Protocol debugger to each browser panel's
// <webview> and records its network traffic, so agents can inspect requests
// (`terminus browser network/request`) or send raw CDP commands.

export interface NetworkEntry {
  id: string;
  method: string;
  url: string;
  resourceType: string | null;
  status: number | null;
  statusText: string | null;
  mimeType: string | null;
  requestHeaders: Record<string, unknown>;
  responseHeaders: Record<string, unknown> | null;
  postData: string | null;
  encodedBytes: number | null;
  startedAt: number;
  durationMs: number | null;
  failed: boolean;
  error: string | null;
  fromCache: boolean;
}

const MAX_ENTRIES = 1000;

interface PanelDebugger {
  contents: WebContents;
  entries: Map<string, NetworkEntry>;
  wallTimes: Map<string, number>;
}

const panels = new Map<string, PanelDebugger>();

export function attachBrowserPanel(panelId: string, webContentsId: number): { attached: boolean; error?: string } {
  const contents = webContents.fromId(webContentsId);
  if (!contents) return { attached: false, error: `webContents ${webContentsId} not found` };

  const existing = panels.get(panelId);
  if (existing?.contents === contents && contents.debugger.isAttached()) return { attached: true };
  if (existing) detachBrowserPanel(panelId);

  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  } catch (error) {
    // Another debugger (e.g. DevTools in some setups) may already own it.
    return { attached: false, error: error instanceof Error ? error.message : String(error) };
  }

  const state: PanelDebugger = { contents, entries: new Map(), wallTimes: new Map() };
  panels.set(panelId, state);

  contents.debugger.on('message', (_event, method, params) => handleMessage(state, method, params));
  contents.debugger.on('detach', () => {
    if (panels.get(panelId) === state) panels.delete(panelId);
  });
  contents.once('destroyed', () => {
    if (panels.get(panelId) === state) panels.delete(panelId);
  });

  void contents.debugger.sendCommand('Network.enable', { maxPostDataSize: 65536 }).catch((error) => {
    console.warn(`Failed to enable CDP network capture for ${panelId}:`, error);
  });
  return { attached: true };
}

export function detachBrowserPanel(panelId: string) {
  const state = panels.get(panelId);
  panels.delete(panelId);
  if (!state || state.contents.isDestroyed()) return;
  try {
    state.contents.debugger.detach();
  } catch {
    // Already detached.
  }
}

function handleMessage(state: PanelDebugger, method: string, params: any) {
  const id = params?.requestId as string | undefined;
  if (!id) return;

  if (method === 'Network.requestWillBeSent') {
    const request = params.request || {};
    // Redirects reuse the request id; keep the latest hop.
    state.entries.set(id, {
      id,
      method: request.method || 'GET',
      url: request.url || '',
      resourceType: params.type ?? null,
      status: null,
      statusText: null,
      mimeType: null,
      requestHeaders: request.headers || {},
      responseHeaders: null,
      postData: typeof request.postData === 'string' ? request.postData : null,
      encodedBytes: null,
      startedAt: typeof params.wallTime === 'number' ? Math.round(params.wallTime * 1000) : Date.now(),
      durationMs: null,
      failed: false,
      error: null,
      fromCache: false
    });
    state.wallTimes.set(id, typeof params.timestamp === 'number' ? params.timestamp : 0);
    if (state.entries.size > MAX_ENTRIES) {
      const oldest = state.entries.keys().next().value;
      if (oldest) {
        state.entries.delete(oldest);
        state.wallTimes.delete(oldest);
      }
    }
    return;
  }

  const entry = state.entries.get(id);
  if (!entry) return;

  // The ExtraInfo events carry the headers actually sent/received on the wire
  // (cookies, auth, etc.), which the base events omit.
  if (method === 'Network.requestWillBeSentExtraInfo' && params.headers) {
    entry.requestHeaders = { ...entry.requestHeaders, ...params.headers };
  } else if (method === 'Network.responseReceivedExtraInfo' && params.headers) {
    entry.responseHeaders = { ...(entry.responseHeaders || {}), ...params.headers };
  } else if (method === 'Network.responseReceived') {
    const response = params.response || {};
    entry.status = typeof response.status === 'number' ? response.status : null;
    entry.statusText = response.statusText ?? null;
    entry.mimeType = response.mimeType ?? null;
    entry.responseHeaders = response.headers || null;
    entry.fromCache = Boolean(response.fromDiskCache || response.fromServiceWorker);
    if (params.type) entry.resourceType = params.type;
  } else if (method === 'Network.loadingFinished') {
    entry.encodedBytes = typeof params.encodedDataLength === 'number' ? params.encodedDataLength : null;
    entry.durationMs = elapsed(state, id, params.timestamp);
  } else if (method === 'Network.loadingFailed') {
    entry.failed = true;
    entry.error = params.canceled ? 'canceled' : (params.blockedReason || params.errorText || 'failed');
    entry.durationMs = elapsed(state, id, params.timestamp);
  }
}

function elapsed(state: PanelDebugger, id: string, timestamp: unknown) {
  const start = state.wallTimes.get(id);
  return start && typeof timestamp === 'number' ? Math.round((timestamp - start) * 1000) : null;
}

function requireState(panelId: string): PanelDebugger {
  const state = panels.get(panelId);
  if (!state || state.contents.isDestroyed()) {
    throw new Error(`CDP is not attached to browser panel ${panelId} yet (wait for the page to load).`);
  }
  return state;
}

export function listNetwork(
  panelId: string,
  options: { limit?: number; filter?: string; failedOnly?: boolean; clear?: boolean } = {}
) {
  const state = requireState(panelId);
  const filter = options.filter?.toLowerCase();
  let entries = [...state.entries.values()];
  if (filter) entries = entries.filter((entry) => entry.url.toLowerCase().includes(filter) || entry.method.toLowerCase() === filter);
  if (options.failedOnly) entries = entries.filter((entry) => entry.failed || (entry.status !== null && entry.status >= 400));
  const limit = Math.max(1, Math.min(options.limit ?? 50, MAX_ENTRIES));
  const result = entries.slice(-limit).map((entry) => ({
    id: entry.id,
    method: entry.method,
    url: entry.url,
    type: entry.resourceType,
    status: entry.status,
    mimeType: entry.mimeType,
    bytes: entry.encodedBytes,
    durationMs: entry.durationMs,
    failed: entry.failed,
    error: entry.error,
    fromCache: entry.fromCache
  }));
  const total = state.entries.size;
  if (options.clear) {
    state.entries.clear();
    state.wallTimes.clear();
  }
  return { panelId, total, count: result.length, cleared: Boolean(options.clear), requests: result };
}

export async function getRequest(panelId: string, requestId: string, includeBody = true) {
  const state = requireState(panelId);
  const entry = state.entries.get(requestId);
  if (!entry) throw new Error(`Request not found: ${requestId} (it may have been evicted).`);

  let body: string | null = null;
  let bodyError: string | null = null;
  if (includeBody && !entry.failed) {
    try {
      const result = await state.contents.debugger.sendCommand('Network.getResponseBody', { requestId }) as { body: string; base64Encoded: boolean };
      body = result.base64Encoded ? `[base64] ${result.body}` : result.body;
      if (body.length > 200000) body = `${body.slice(0, 200000)}...[truncated]`;
    } catch (error) {
      bodyError = error instanceof Error ? error.message : String(error);
    }
  }
  return { ...entry, responseBody: body, responseBodyError: bodyError };
}

export async function sendCdpCommand(panelId: string, method: string, params: Record<string, unknown> = {}) {
  if (!/^[A-Z][A-Za-z]+\.[a-zA-Z]+$/.test(method)) throw new Error(`Invalid CDP method: ${method}`);
  const state = requireState(panelId);
  return state.contents.debugger.sendCommand(method, params);
}
