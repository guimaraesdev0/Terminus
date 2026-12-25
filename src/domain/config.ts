/**
 * Backend API configuration for Terminus.
 *
 * Default development endpoint: http://localhost:3000/api (Next.js internal backend in terminus-landingpagept2)
 * Default production endpoint: https://www.terminusdev.app/api (Vercel Hobby zero-cost deployment)
 * Call the www host directly so the desktop WebView fetch stays on a CORS-enabled response.
 * Can be overridden at build time via VITE_API_BASE_URL or at runtime via localStorage ('terminus_api_url').
 */
export const API_CONFIG = {
  LOCAL_BACKEND_URL: 'http://localhost:3000/api',
  PRODUCTION_BACKEND_URL: 'https://www.terminusdev.app/api',
  /**
   * Controls whether the in-app News & Changelogs modal/button is enabled inside the desktop app.
   * Disabled by default (`false`) for launch so only the Auto-Update & Update Banner are active.
   * Set `VITE_ENABLE_IN_APP_NEWS=true` in `.env` to re-enable in the future.
   */
  get enableInAppNews(): boolean {
    return (import.meta as any).env?.VITE_ENABLE_IN_APP_NEWS === 'true';
  },
  get baseUrl(): string {
    const customUrl = typeof localStorage !== 'undefined' ? localStorage.getItem('terminus_api_url') : null;
    if (customUrl) return customUrl.replace(/\/+$/, '');
    const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
    if (envUrl) return envUrl.replace(/\/+$/, '');
    const isDev = Boolean((import.meta as any).env?.DEV);
    return (isDev ? API_CONFIG.LOCAL_BACKEND_URL : API_CONFIG.PRODUCTION_BACKEND_URL).replace(/\/+$/, '');
  },
  setCustomBaseUrl(url: string | null): void {
    if (url) {
      localStorage.setItem('terminus_api_url', url.trim());
    } else {
      localStorage.removeItem('terminus_api_url');
    }
  }
};
