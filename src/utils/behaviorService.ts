import type { AppSettings, AppSettingsPatch } from '../domain/settings';

export async function getBehaviorSettings(): Promise<AppSettings> {
  return window.ipcRenderer.invoke('behavior:get-config');
}

export async function setBehaviorSettings(
  patch: AppSettingsPatch
): Promise<{ success: boolean; settings?: AppSettings; error?: string }> {
  return window.ipcRenderer.invoke('behavior:set-config', patch);
}
