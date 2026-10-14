import { useState, useEffect } from 'react';
import type { UpdateInfo } from '../domain/updates';
import { checkForUpdates as apiCheckForUpdates } from './updateService';

export interface UpdateStateSnapshot {
  updateInfo: UpdateInfo | null;
  isRateLimited: boolean;
  isChecking: boolean;
  isDismissed: boolean;
  newsModalOpen: boolean;
  newsModalInitialTarget?: string;
}

class UpdateStateManager {
  private updateInfo: UpdateInfo | null = null;
  private isRateLimited = false;
  private isChecking = false;
  private isDismissed = false;
  private newsModalOpen = false;
  private newsModalInitialTarget?: string;
  private listeners = new Set<() => void>();
  private checkIntervalId?: ReturnType<typeof setInterval>;

  constructor() {
    // Initial check on load
    void this.check();

    // Check periodically every 15 minutes
    if (typeof window !== 'undefined') {
      this.checkIntervalId = setInterval(() => {
        void this.check();
      }, 15 * 60 * 1000);
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error('Update state listener error:', err);
      }
    });
  }

  public async check(): Promise<void> {
    if (this.isChecking) return;
    this.isChecking = true;
    this.notify();

    try {
      const result = await apiCheckForUpdates();
      if (result.isRateLimited) {
        this.isRateLimited = true;
      } else {
        this.isRateLimited = false;
        if (result.updateInfo) {
          this.updateInfo = result.updateInfo;
        }
      }
    } catch {
      // Background check failures are non-blocking
    } finally {
      this.isChecking = false;
      this.notify();
    }
  }

  public getSnapshot(): UpdateStateSnapshot {
    return {
      updateInfo: this.updateInfo,
      isRateLimited: this.isRateLimited,
      isChecking: this.isChecking,
      isDismissed: this.isDismissed,
      newsModalOpen: this.newsModalOpen,
      newsModalInitialTarget: this.newsModalInitialTarget
    };
  }

  public dismissBanner(): void {
    this.isDismissed = true;
    this.notify();
  }

  public resetDismiss(): void {
    this.isDismissed = false;
    this.notify();
  }

  public openNewsModal(initialTarget?: string): void {
    this.newsModalOpen = true;
    this.newsModalInitialTarget = initialTarget;
    this.notify();
  }

  public closeNewsModal(): void {
    this.newsModalOpen = false;
    this.newsModalInitialTarget = undefined;
    this.notify();
  }

  public cleanup(): void {
    if (this.checkIntervalId) {
      clearInterval(this.checkIntervalId);
    }
  }
}

export const updateStateManager = new UpdateStateManager();

export function useUpdateState() {
  const [snapshot, setSnapshot] = useState<UpdateStateSnapshot>(() => updateStateManager.getSnapshot());

  useEffect(() => {
    return updateStateManager.subscribe(() => {
      setSnapshot(updateStateManager.getSnapshot());
    });
  }, []);

  return {
    ...snapshot,
    check: () => updateStateManager.check(),
    dismissBanner: () => updateStateManager.dismissBanner(),
    resetDismiss: () => updateStateManager.resetDismiss(),
    openNewsModal: (target?: string) => updateStateManager.openNewsModal(target),
    closeNewsModal: () => updateStateManager.closeNewsModal()
  };
}
