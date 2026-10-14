/**
 * Backend API configuration for Terminus.
 *
 * Current development default: http://localhost:8000 (local Terminus-API)
 * Future production endpoint: https://api.terminus.dev
 */
export const API_CONFIG = {
  LOCAL_BACKEND_URL: 'http://localhost:8000',
  PRODUCTION_BACKEND_URL: 'https://api.terminus.dev',
  get baseUrl(): string {
    return (
      (import.meta as any).env?.VITE_API_BASE_URL ||
      localStorage.getItem('terminus_api_url') ||
      API_CONFIG.LOCAL_BACKEND_URL
    ).replace(/\/+$/, '');
  },
  setCustomBaseUrl(url: string | null): void {
    if (url) {
      localStorage.setItem('terminus_api_url', url.trim());
    } else {
      localStorage.removeItem('terminus_api_url');
    }
  }
};
