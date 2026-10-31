import { API_CONFIG } from '../domain/config';
import { isNewerVersion, type UpdateInfo } from '../domain/updates';
import type { ReleaseChannel } from '../domain/news';

declare const __TERMINUS_BUILD__: { channel: ReleaseChannel; productName: string };

export async function getCurrentAppVersion(): Promise<string> {
  const simulated = localStorage.getItem('terminus_simulated_version');
  if (simulated) return simulated;
  try {
    const version = await (window as any).ipcRenderer.invoke('get-version');
    if (typeof version === 'string' && version) return version;
  } catch { }
  return (window as any).appVersion || '0.0.0';
}

export function getCurrentReleaseChannel(): ReleaseChannel {
  const simulated = localStorage.getItem('terminus_simulated_channel');
  if (simulated === 'canary' || simulated === 'stable') return simulated;
  try {
    if (typeof __TERMINUS_BUILD__ !== 'undefined' && __TERMINUS_BUILD__?.channel) {
      return __TERMINUS_BUILD__.channel;
    }
  } catch { }
  return 'stable';
}

export interface CheckUpdateResult {
  updateInfo: UpdateInfo | null;
  isRateLimited: boolean;
  error?: string;
}

/**
 * Checks for application updates from the backend releases API.
 * Supports rate-limiting detection and OS download matching.
 */
export async function checkForUpdates(channel?: ReleaseChannel): Promise<CheckUpdateResult> {
  const effectiveChannel = channel || getCurrentReleaseChannel();
  const currentVersion = await getCurrentAppVersion();
  const url = `${API_CONFIG.baseUrl}/releases/latest?channel=${effectiveChannel}`;

  try {
    const response = await fetch(url);

    if (response.status === 429) {
      return { updateInfo: null, isRateLimited: true, error: 'Rate limit reached. Please wait.' };
    }

    if (!response.ok) {
      return { updateInfo: null, isRateLimited: false, error: `Server error: ${response.status}` };
    }

    const data = await response.json();
    const latestVersion = data.version;

    // Detect user's OS to choose optimal download link
    const platform = (window as any).sysInfo?.platform || (navigator.userAgent.includes('Mac') ? 'darwin' : 'win32');
    const arch = (window as any).sysInfo?.arch || 'x64';

    let downloadUrl = data.downloads?.windows?.url;
    if (platform === 'darwin') {
      downloadUrl = arch === 'arm64' ? data.downloads?.macAppleSilicon?.url : data.downloads?.macIntel?.url;
    } else if (platform === 'linux') {
      downloadUrl = data.downloads?.linux?.url;
    }

    const osParam = platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : 'win';
    const archParam = arch === 'arm64' ? 'arm64' : 'x64';
    const available = isNewerVersion(latestVersion, currentVersion, effectiveChannel);

    // Always route through /releases/download/latest so private/public GitHub Release redirects are generated fresh on click
    const freshRedirectDownloadUrl = `${API_CONFIG.baseUrl}/releases/download/latest?os=${osParam}&arch=${archParam}&channel=${effectiveChannel}`;

    const updateInfo: UpdateInfo = {
      available,
      currentVersion,
      latestVersion,
      channel: effectiveChannel,
      downloadUrl: freshRedirectDownloadUrl || downloadUrl,
      downloads: data.downloads
    };

    return { updateInfo, isRateLimited: false };
  } catch (error) {
    return {
      updateInfo: null,
      isRateLimited: false,
      error: error instanceof Error ? error.message : 'Failed to connect to update server'
    };
  }
}

/**
 * Opens the download link in the user's default web browser.
 */
export async function openUpdateDownload(downloadUrl: string): Promise<void> {
  try {
    await (window as any).ipcRenderer.invoke('open-external-url', downloadUrl);
  } catch {
    window.open(downloadUrl, '_blank');
  }
}
