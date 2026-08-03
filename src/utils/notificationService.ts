import type { AppSettings, AppSettingsPatch } from '../domain/settings';

export interface NotificationChannelStatus {
  supported: boolean;
  channel: string;
}

export type NotificationSettingsSnapshot = AppSettings & { channel: NotificationChannelStatus };

export async function getNotificationSettings(): Promise<NotificationSettingsSnapshot> {
  return window.ipcRenderer.invoke('notifications:get-config');
}

export async function setNotificationSettings(
  patch: AppSettingsPatch
): Promise<{ success: boolean; settings?: AppSettings; error?: string }> {
  return window.ipcRenderer.invoke('notifications:set-config', patch);
}

export async function sendTestNotification(): Promise<{ success: boolean }> {
  return window.ipcRenderer.invoke('notifications:test');
}
