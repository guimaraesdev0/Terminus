import { useEffect, useRef, useState } from 'react';
import { BrowserSettingsSchema, parseBrowserSettings, getBrowserDimensions, MIN_BROWSER_WIDTH, MIN_BROWSER_HEIGHT, MAX_BROWSER_SIZE, type BrowserSettings } from '../../domain/browser';
import type { RuntimePanel } from '../../domain/runtime';
import { Select } from '../ui/Select';

export type BrowserSettingsTab = 'general' | 'proxy' | 'identity';
interface Props {
  panel: RuntimePanel;
  onClose: () => void;
  onSave: (name: string, settings: BrowserSettings) => Promise<void>;
}

export function BrowserSettingsPanel({ panel, onClose, onSave }: Props) {
  const [tab, setTab] = useState<BrowserSettingsTab>('general');
  const [name, setName] = useState(panel.name);
  const [settings, setSettings] = useState<BrowserSettings>(() => ({ ...parseBrowserSettings(panel.metadata.browser_settings), ...getBrowserDimensions(panel) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => previousFocus?.focus();
  }, []);
  const field = 'w-full rounded-[2px] border border-line-2 bg-transparent p-2 text-[12px] text-fg outline-none focus:border-accent';
  const label = 'mb-1.5 block text-[10px] text-fg-mid';
  const patch = (value: Partial<BrowserSettings>) => { setSettings((current) => ({ ...current, ...value })); setError(null); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const result = BrowserSettingsSchema.safeParse(settings);
    if (!result.success) { setError(result.error.issues[0].message); return; }
    if (!name.trim()) { setError('Enter a browser name.'); return; }
    setBusy(true); setError(null);
    try { await onSave(name.trim(), result.data); onClose(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not update browser settings.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-panel/35" onMouseDown={() => { if (!busy) onClose(); }} onPointerDown={(event) => event.stopPropagation()}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Browser settings" className="flex h-[540px] max-h-[calc(100dvh-64px)] w-[480px] max-w-[calc(100vw-32px)] flex-col border border-line bg-panel shadow-2xl" onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); if (!busy) onClose(); }
      if (event.key !== 'Tab') return;
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
      <header className="flex items-center justify-between border-b border-line p-4">
        <div><h2 className="m-0 text-[13px] font-medium text-fg">Browser settings</h2><p className="mt-1 text-[10px] text-fg-mid">{panel.name}</p></div>
        <button type="button" aria-label="Close browser settings" disabled={busy} onClick={onClose} className="p-1 text-fg-mid hover:text-fg focus-visible:outline focus-visible:outline-accent">×</button>
      </header>
      <nav aria-label="Browser settings sections" className="flex gap-4 border-b border-line px-4">
        {(['general', 'proxy', 'identity'] as const).map((section) => <button key={section} type="button" aria-current={tab === section ? 'page' : undefined} onClick={() => setTab(section)} className={`border-b py-3 text-[11px] transition-colors ${tab === section ? 'border-accent text-accent' : 'border-transparent text-fg-mid hover:text-fg'}`}>{section === 'identity' ? 'User agent' : section === 'general' ? 'General' : 'Proxy'}</button>)}
      </nav>
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <fieldset disabled={busy} className="min-h-0 flex-1 space-y-5 overflow-y-auto border-0 p-4">
          {tab === 'general' && <>
            <div><label htmlFor="browser-name" className={label}>Name</label><input id="browser-name" className={field} value={name} onChange={(event) => setName(event.target.value)} /></div>
            <div><span className={label}>Provider</span><div className="flex items-center justify-between border border-line p-3 text-[11px] text-fg"><span>Chromium</span><span className="text-[10px] text-fg-mid">Embedded</span></div></div>
            <div>
              <span className={label}>Panel dimensions · px</span>
              <div className="grid grid-cols-2 gap-3">
                <div><label htmlFor="browser-width" className={label}>Width</label><input id="browser-width" type="number" min={MIN_BROWSER_WIDTH} max={MAX_BROWSER_SIZE} step={1} value={settings.width || ''} onChange={(event) => patch({ width: Number(event.target.value) })} className={field} required /></div>
                <div><label htmlFor="browser-height" className={label}>Height</label><input id="browser-height" type="number" min={MIN_BROWSER_HEIGHT} max={MAX_BROWSER_SIZE} step={1} value={settings.height || ''} onChange={(event) => patch({ height: Number(event.target.value) })} className={field} required /></div>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-fg-mid">Drag any edge or corner to resize freely. Dimensions include the panel header and address bar.</p>
            </div>
            <p className="text-[11px] leading-relaxed text-fg-mid">Each browser has its own session. Proxy and user agent settings apply to this panel and are restored when you reopen the project.</p>
          </>}
          {tab === 'proxy' && <>
            <div><label htmlFor="browser-proxy-mode" className={label}>Connection</label><Select id="browser-proxy-mode" value={settings.proxyMode} onChange={(proxyMode) => patch({ proxyMode })} options={[{ value: 'system', label: 'System proxy' }, { value: 'direct', label: 'Direct connection' }, { value: 'custom', label: 'Custom proxy' }]} /></div>
            {settings.proxyMode === 'custom' && <>
              <div><label htmlFor="browser-proxy" className={label}>Proxy server</label><input autoFocus id="browser-proxy" className={field} placeholder="http://127.0.0.1:8080" value={settings.proxyRules} onChange={(event) => patch({ proxyRules: event.target.value })} /><p className="mt-2 text-[10px] leading-relaxed text-fg-mid">HTTP, HTTPS, SOCKS4 or SOCKS5 host and port. Use a proxy without authentication.</p></div>
              <div><label htmlFor="browser-bypass" className={label}>Bypass rules · optional</label><input id="browser-bypass" className={field} placeholder="localhost;127.0.0.1;*.internal" value={settings.proxyBypassRules} onChange={(event) => patch({ proxyBypassRules: event.target.value })} /></div>
            </>}
            <p className="text-[11px] leading-relaxed text-fg-mid">Applying a new proxy closes existing connections and reloads this browser.</p>
          </>}
          {tab === 'identity' && <>
            <div><label htmlFor="browser-user-agent" className={label}>User agent</label><textarea id="browser-user-agent" className={`${field} min-h-[140px] resize-y`} placeholder="Leave empty to use the browser default" value={settings.userAgent} onChange={(event) => patch({ userAgent: event.target.value })} /></div>
            <button type="button" onClick={() => patch({ userAgent: '' })} className="text-[11px] text-accent hover:underline">Restore browser default</button>
            <p className="text-[11px] leading-relaxed text-fg-mid">Updates both request headers and navigator.userAgent. The page reloads when you apply a change.</p>
          </>}
        </fieldset>
        {error && <p role="alert" className="mx-4 mb-3 border-l-2 border-err pl-2 text-[11px] text-err">{error}</p>}
        <footer className="flex justify-end gap-2 border-t border-line p-4">
          <button type="button" disabled={busy} onClick={onClose} className="border border-line-2 px-3 py-2 text-[11px] text-fg-mid hover:text-fg disabled:opacity-40">Cancel</button>
          <button type="submit" disabled={busy} className="border border-accent/35 bg-accent/10 px-3 py-2 text-[11px] text-accent hover:bg-accent/20 disabled:opacity-40">{busy ? 'Applying…' : 'Apply changes'}</button>
        </footer>
      </form>
    </div>
    </div>
  );
}
