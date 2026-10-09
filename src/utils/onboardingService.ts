import type { OnboardingSettings } from '../domain/settings';
import type { Theme } from '../theme/Default';

export interface OnboardingInfo {
  state: OnboardingSettings;
  version: string;
  channel: 'stable' | 'canary' | 'development';
}

export async function getOnboarding(): Promise<OnboardingInfo> {
  return window.ipcRenderer.invoke('onboarding:get');
}

export async function finishOnboarding(status: 'completed' | 'skipped', theme: Theme): Promise<void> {
  if (status === 'completed') {
    const saved = await window.ipcRenderer.invoke('save-theme', theme);
    if (!saved) throw new Error('Could not save your theme. Please try again.');
  }
  await window.ipcRenderer.invoke('onboarding:finish', status);
}
