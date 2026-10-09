import { app, session, webContents, type WebContents } from 'electron';
import fs from 'node:fs';
import { BROWSER_START_URL, browserPartition, parseBrowserSettings, type BrowserSettings } from '../../src/domain/browser';

const configurations = new Map<string, BrowserSettings>();
const contentsByPanel = new Map<string, WebContents>();
const queues = new Map<string, Promise<unknown>>();

export async function configureBrowser(panelId: string, input: unknown, startPagePath: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(panelId)) throw new Error('Invalid browser panel id.');
  const settings = parseBrowserSettings(input);
  const previous = queues.get(panelId) || Promise.resolve();
  const operation = previous.catch(() => undefined).then(async () => {
    const browserSession = session.fromPartition(browserPartition(panelId));
    if (!browserSession.protocol.isProtocolHandled('terminus')) {
      browserSession.protocol.handle('terminus', (request) => {
        if (request.url !== BROWSER_START_URL) return new Response('Not found', { status: 404 });
        return new Response(fs.readFileSync(startPagePath), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      });
    }
    const old = configurations.get(panelId);
    const proxyChanged = !old || old.proxyMode !== settings.proxyMode || old.proxyRules !== settings.proxyRules || old.proxyBypassRules !== settings.proxyBypassRules;
    if (proxyChanged) {
      await browserSession.setProxy(settings.proxyMode === 'custom'
        ? { mode: 'fixed_servers', proxyRules: settings.proxyRules.trim(), proxyBypassRules: settings.proxyBypassRules.trim() }
        : { mode: settings.proxyMode });
      await browserSession.closeAllConnections();
    }
    const userAgent = settings.userAgent.trim() || app.userAgentFallback;
    browserSession.setUserAgent(userAgent);
    const contents = contentsByPanel.get(panelId);
    if (contents && !contents.isDestroyed()) {
      contents.setUserAgent(userAgent);
      if (old && (proxyChanged || old.userAgent !== settings.userAgent)) contents.reload();
    }
    configurations.set(panelId, settings);
    return settings;
  });
  queues.set(panelId, operation);
  try { return await operation; } finally { if (queues.get(panelId) === operation) queues.delete(panelId); }
}

export function registerBrowserContents(panelId: string, contentsId: number, host?: WebContents) {
  const contents = webContents.fromId(contentsId);
  if (!contents || contents.session !== session.fromPartition(browserPartition(panelId))) throw new Error('Browser session does not match this panel.');
  if (contentsByPanel.get(panelId) === contents) return;
  contentsByPanel.set(panelId, contents);
  contents.on('context-menu', (event, params) => {
    event.preventDefault();
    if (host && !host.isDestroyed()) host.send('browser:context-menu', { panelId, x: params.x, y: params.y });
  });
  contents.once('destroyed', () => { if (contentsByPanel.get(panelId) === contents) contentsByPanel.delete(panelId); });
}
