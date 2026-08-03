import type { AppSettings, AppSettingsPatch } from '../domain/settings';

export async function getSpeechSettings(): Promise<AppSettings> {
  return window.ipcRenderer.invoke('speech:get-config');
}

export async function setSpeechSettings(
  patch: AppSettingsPatch
): Promise<{ success: boolean; settings?: AppSettings; error?: string }> {
  return window.ipcRenderer.invoke('speech:set-config', patch);
}
