import { z } from 'zod';

export const BROWSER_START_URL = 'terminus://browser/start';
export const browserPartition = (panelId: string) => `persist:terminus-browser-${panelId}`;
export const MIN_BROWSER_WIDTH = 320;
export const MIN_BROWSER_HEIGHT = 220;
export const MAX_BROWSER_SIZE = 16384;
export function getBrowserDimensions(panel: { colSpan?: number; rowSpan?: number; metadata: { browser_settings?: { width?: number; height?: number } } }) {
  return {
    width: panel.metadata.browser_settings?.width ?? Math.max(MIN_BROWSER_WIDTH, Math.round(620 / 3 * (panel.colSpan || 3))),
    height: panel.metadata.browser_settings?.height ?? Math.max(MIN_BROWSER_HEIGHT, Math.round(360 * (panel.rowSpan || 1)))
  };
}

export const BrowserSettingsSchema = z.object({
  width: z.number().int().min(MIN_BROWSER_WIDTH).max(MAX_BROWSER_SIZE).optional(),
  height: z.number().int().min(MIN_BROWSER_HEIGHT).max(MAX_BROWSER_SIZE).optional(),
  proxyMode: z.enum(['system', 'direct', 'custom']).default('system'),
  proxyRules: z.string().max(2048).default(''),
  proxyBypassRules: z.string().max(2048).refine((value) => !/[\r\n\0]/.test(value), 'Bypass rules cannot contain control characters.').default(''),
  userAgent: z.string().max(2048).refine((value) => [...value].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127), 'User agent cannot contain control characters.').default('')
}).superRefine((settings, context) => {
  if (settings.proxyMode !== 'custom') return;
  if (!settings.proxyRules.trim()) context.addIssue({ code: 'custom', path: ['proxyRules'], message: 'Enter a proxy server.' });
  if (/[\r\n\0@]/.test(settings.proxyRules)) context.addIssue({ code: 'custom', path: ['proxyRules'], message: 'Use proxy host and port without embedded credentials.' });
  const validEndpoints = settings.proxyRules.split(';').every((rule) => rule.split(',').every((endpoint) => {
    const match = endpoint.trim().replace(/^(https?|socks)=/i, '').match(/^(?:(?:https?|socks[45]):\/\/)?(?:\[[\da-f:]+\]|[^:\s/;,=@]+):(\d+)$/i);
    return match && Number(match[1]) >= 1 && Number(match[1]) <= 65535;
  }));
  if (settings.proxyRules.trim() && !validEndpoints) context.addIssue({ code: 'custom', path: ['proxyRules'], message: 'Use a valid proxy host:port, such as http://127.0.0.1:8080.' });
});
export type BrowserSettings = z.infer<typeof BrowserSettingsSchema>;
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = { proxyMode: 'system', proxyRules: '', proxyBypassRules: '', userAgent: '' };

export function parseBrowserSettings(value: unknown): BrowserSettings {
  return BrowserSettingsSchema.parse(value || {});
}
